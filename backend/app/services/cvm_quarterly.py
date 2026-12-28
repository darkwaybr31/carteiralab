"""Quarterly reports (ITR): the last quarter and the last 12 months of each company.

Last 12 months = last full year (DFP) + this year so far - the same months of last year. Both partial figures are in the
same ITR, so restated values of last year are already taken into account.
"""

from datetime import date, datetime, timezone

import httpx
from sqlalchemy.orm import Session

from app.models import CvmQuarterCache, CvmStatementCache
from app.schemas import QuarterResultOut
from app.services.cvm_data import (
    _clean_b3_ticker,
    _new_bucket,
    _open_zip,
    add_account,
    bucket_figures,
    iter_share_counts,
    iter_statement_rows,
)

CVM_ITR_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/ITR/DADOS/itr_cia_aberta_{year}.zip"
FLOWS = ("revenue", "ebitda", "net_income", "net_income_parent", "dividends_paid")


def parse_itr_zip_bytes(zip_bytes: bytes, cnpjs: set[str]) -> dict[str, dict]:
    """By company: reference date, balance, and figures of the year to date and of the quarter, now and a year before."""
    periods: dict[tuple[str, str, bool, str], dict] = {}  # (cnpj, reference date, is current, first day)
    shares: dict[tuple[str, str], float | None] = {}
    with _open_zip(zip_bytes) as zf:
        for kind, cnpj, row, value in iter_statement_rows(zf, cnpjs):
            current = not (row.get("ORDEM_EXERC") or "").strip().upper().startswith("PEN")
            start = "" if kind in ("bpa", "bpp") else (row.get("DT_INI_EXERC") or "").strip()
            key = (cnpj, (row.get("DT_REFER") or "").strip(), current, start)
            add_account(periods.setdefault(key, _new_bucket()), kind, row, value)
        for cnpj, day, count in iter_share_counts(zf, cnpjs):
            shares[(cnpj, day)] = count

    out: dict[str, dict] = {}
    for cnpj in cnpjs:
        last = max((ref for c, ref, current, _ in periods if c == cnpj and current), default=None)
        if last is None:
            continue

        def figures(current: bool, pick) -> dict | None:
            starts = [s for c, ref, cur, s in periods if (c, ref, cur) == (cnpj, last, current) and s]
            return bucket_figures(periods[(cnpj, last, current, pick(starts))]) if starts else None

        balance = periods.get((cnpj, last, True, ""))
        is_bank = any(b["is_bank"] for (c, *_), b in periods.items() if c == cnpj)
        if balance is not None and is_bank:
            balance["is_bank"] = True  # only the income statement tells a bank apart
        year_starts = [s for c, ref, cur, s in periods if (c, ref, cur) == (cnpj, last, True) and s]
        out[cnpj] = {
            "reference_date": date.fromisoformat(last),
            "from_january": bool(year_starts) and min(year_starts)[4:] == "-01-01",
            "balance": bucket_figures(balance) if balance else None,
            "shares": shares.get((cnpj, last)),
            "year": figures(True, min),
            "year_before": figures(False, min),
            "quarter": figures(True, max),
            "quarter_before": figures(False, max),
        }
    return out


def last_12_months(annual: CvmStatementCache, itr: dict) -> dict | None:
    """None when the annual report is not the one just before the quarter."""
    year, before = itr["year"], itr["year_before"]
    if not year or not before or not itr["from_january"] or annual.fiscal_year != itr["reference_date"].year - 1:
        return None
    out: dict[str, float | None] = {}
    for name in FLOWS:
        parts = (getattr(annual, name), year[name], before[name])
        if name == "dividends_paid":
            # A part of the year without the line had no payment; without it in the whole year, the line has another name
            out[name] = None if parts[0] is None else round(sum(s * (p or 0.0) for s, p in zip((1, 1, -1), parts)), 3)
        else:
            out[name] = None if any(p is None for p in parts) else round(parts[0] + parts[1] - parts[2], 3)
    return out if out["revenue"] is not None and out["net_income"] is not None else None


def save_quarters(db: Session, parsed: dict[str, dict], cnpj_to_tickers: dict[str, list[str]]) -> set[str]:
    saved: set[str] = set()
    for cnpj, itr in parsed.items():
        for ticker in cnpj_to_tickers[cnpj]:
            annual = (
                db.query(CvmStatementCache)
                .filter(CvmStatementCache.ticker == ticker, CvmStatementCache.fiscal_year == itr["reference_date"].year - 1)
                .first()
            )
            flows = last_12_months(annual, itr) if annual else None
            if flows is None or itr["balance"] is None:
                continue
            quarter, before = itr["quarter"] or {}, itr["quarter_before"] or {}
            db.merge(CvmQuarterCache(
                ticker=ticker, reference_date=itr["reference_date"], **flows,
                quarter_revenue=quarter.get("revenue"), quarter_revenue_before=before.get("revenue"),
                quarter_net_income=quarter.get("net_income"), quarter_net_income_before=before.get("net_income"),
                net_debt=itr["balance"]["net_debt"], equity_parent=itr["balance"]["equity_parent"], shares=itr["shares"],
                updated_at=datetime.now(timezone.utc),
            ))
            saved.add(ticker)
    db.commit()
    return saved


def sync_quarterly(
    db: Session, client: httpx.Client, cnpj_to_tickers: dict[str, list[str]], today: date, warnings: list[str]
) -> set[str]:
    # The first quarter only comes out in May: until then the last ITR is the one of September of the previous year
    for year in (today.year, today.year - 1):
        try:
            resp = client.get(CVM_ITR_URL.format(year=year))
            if resp.status_code == 404:
                continue
            resp.raise_for_status()
            parsed = parse_itr_zip_bytes(resp.content, set(cnpj_to_tickers))
            if parsed:
                return save_quarters(db, parsed, cnpj_to_tickers)
        except Exception as exc:
            db.rollback()
            warnings.append(f"CVM ITR {year} indisponível ({type(exc).__name__}).")
            break
    return set()


def get_quarter(db: Session, symbol: str) -> QuarterResultOut | None:
    row = db.get(CvmQuarterCache, _clean_b3_ticker(symbol))
    if row is None:
        return None
    return QuarterResultOut(
        ticker=row.ticker, reference_date=row.reference_date,
        quarter_revenue=row.quarter_revenue, quarter_revenue_before=row.quarter_revenue_before,
        quarter_net_income=row.quarter_net_income, quarter_net_income_before=row.quarter_net_income_before,
        revenue_12m=row.revenue, net_income_12m=row.net_income,
    )
