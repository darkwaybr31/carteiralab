"""Per-share figures and multiples, the same for the Screener and the Terminal.

Order of preference: last 12 months from the quarterly reports of CVM, annual report from CVM, then the catalog. Both are brought to the current price and adjusted for the
splits and bonuses that came after them.
"""

from collections.abc import Iterable
from datetime import date
import math

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.market_db import b3_kind
from app.models import Asset, CvmQuarterCache, CvmStatementCache, HistoricalPrice, SplitEvent
from app.schemas import CvmFiiOfficialOut
from app.services.cvm_data import get_cached_cvm_fiis_map
from app.services.market_data import CATALOG_DATE, infer_yahoo_symbol

SHARES_PER_UNIT = {"TAEE11": 3, "SANB11": 2, "KLBN11": 5, "BPAC11": 3, "ENGI11": 5, "ALUP11": 3, "SAPR11": 5, "BRBI11": 3}
CATALOG_SOURCE = "Catálogo"

Splits = Iterable[tuple[date, float]]


def _clean(ticker: str) -> str:
    return ticker.strip().upper().removesuffix(".SA").removesuffix("-USD")


class Fundamentals:
    """Everything stored about fundamentals, read once per request."""

    def __init__(self, db: Session) -> None:
        self.statements: dict[str, CvmStatementCache] = {}
        for stmt in db.query(CvmStatementCache).order_by(CvmStatementCache.fiscal_year).all():
            self.statements[stmt.ticker] = stmt  # the last one is the most recent
        self.quarters: dict[str, CvmQuarterCache] = {q.ticker: q for q in db.query(CvmQuarterCache).all()}
        self.fiis: dict[str, CvmFiiOfficialOut] = get_cached_cvm_fiis_map(db)
        self._splits: dict[str, dict[date, float]] = {}
        for event in db.query(SplitEvent).all():
            self._splits.setdefault(event.symbol, {})[event.event_date] = event.factor
        self._prices = {
            a.ticker.upper(): float(a.last_price)
            for a in db.query(Asset).all()
            if a.last_price and a.last_price > 0 and a.asset_class != "renda_fixa"
        }
        latest = (
            db.query(HistoricalPrice.symbol, func.max(HistoricalPrice.price_date).label("day"))
            .group_by(HistoricalPrice.symbol)
            .subquery()
        )
        self._closes: dict[str, float] = {
            symbol: float(close)
            for symbol, close in db.query(HistoricalPrice.symbol, HistoricalPrice.close_price).join(
                latest, (HistoricalPrice.symbol == latest.c.symbol) & (HistoricalPrice.price_date == latest.c.day)
            )
        }

    @property
    def version(self) -> tuple:
        """Changes when CVM data is synchronized, so that cached screens are rebuilt."""
        stamps = [str(s.updated_at) for s in (*self.statements.values(), *self.quarters.values())] + [str(f.updated_at) for f in self.fiis.values()]
        return len(stamps), max(stamps, default="")

    def stored_price(self, row: dict) -> float | None:
        """Price of the portfolio, or the last quote downloaded; None when only the catalog price exists."""
        ticker = _clean(row["ticker"])
        return self._prices.get(ticker) or self._closes.get(infer_yahoo_symbol(ticker, row["asset_class"]) or "")

    def row_for(self, ticker: str, catalog_row: dict | None) -> dict | None:
        """The catalog row, or a bare one for a company or fund that only CVM knows."""
        if catalog_row is not None:
            return catalog_row
        clean = _clean(ticker)
        if clean in self.statements:
            return {"ticker": clean, "asset_class": "acoes_br"}
        return {"ticker": clean, "asset_class": "fiis"} if clean in self.fiis else None

    def _from_cvm(self, row: dict, price: float, ticker: str, splits: dict[date, float]) -> dict | None:
        annual, quarter = self.statements.get(ticker), self.quarters.get(ticker)
        out = None
        if quarter is not None and (annual is None or quarter.reference_date.year > annual.fiscal_year):
            source = f"CVM 12 meses até {quarter.reference_date:%m/%Y}"
            out = _from_statement(row, price, quarter, quarter.reference_date, source, splits)
        if out is None and annual is not None:
            out = _from_statement(row, price, annual, date(annual.fiscal_year, 12, 31), f"CVM {annual.fiscal_year}", splits)
        return out

    def effective(self, row: dict, price: float, extra_splits: Splits = ()) -> dict:
        ticker = _clean(row["ticker"])
        splits = {**self._splits.get(infer_yahoo_symbol(ticker, row["asset_class"]) or "", {}), **dict(extra_splits)}
        out = None
        if row["asset_class"] == "acoes_br":
            out = self._from_cvm(row, price, ticker, splits)
        if out is None:
            out = _reprice(row, price, _new_shares(splits, CATALOG_DATE))
        fii = self.fiis.get(ticker) if row["asset_class"] == "fiis" else None
        if fii is not None:
            _apply_fii_report(out, price, fii)
        return out


def _new_shares(splits: dict[date, float], since: date) -> float:
    return math.prod(factor for day, factor in splits.items() if day > since)


def _reprice(row: dict, price: float, new_shares: float) -> dict:
    """Move the catalog multiples from the catalog price to the current one; the fundamentals stay the same.

    ``new_shares`` is how many shares one catalog share became through splits and bonuses since then.
    """
    out = {**row, "fundamentals_source": CATALOG_SOURCE}
    if not row.get("price"):
        return out
    ratio = price * new_shares / float(row["price"])
    for key in ("lpa", "vpa", "dpa_12m"):
        if row.get(key) is not None and new_shares != 1.0:
            out[key] = round(row[key] / new_shares, 4)
    for key in ("pe_ratio", "pb_ratio"):
        if row.get(key) is not None:
            out[key] = round(row[key] * ratio, 2)
    if row.get("dividend_yield_pct") is not None:
        out["dividend_yield_pct"] = round(row["dividend_yield_pct"] / ratio, 2)
    ev, debt = row.get("ev_ebitda"), row.get("debt_ebitda")
    if ev is not None and debt is not None and ev > debt:
        out["ev_ebitda"] = round((ev - debt) * ratio + debt, 2)  # only the market cap follows the price
    return out


def _from_statement(
    row: dict,
    price: float,
    stmt: CvmStatementCache | CvmQuarterCache,
    closed_on: date,
    source: str,
    splits: dict[date, float],
) -> dict | None:
    """Replace the catalog figures with the reported ones; None when the report has no share count."""
    ticker = _clean(row["ticker"])
    if not stmt.shares or stmt.equity_parent is None or (b3_kind(ticker) == "unit" and ticker not in SHARES_PER_UNIT):
        return None
    later = _new_shares(splits, closed_on)
    shares_bn = stmt.shares * later / SHARES_PER_UNIT.get(ticker, 1) / 1e9
    income = stmt.net_income_parent or stmt.net_income  # zero: the split was not filled in
    market_cap = price * shares_bn
    has_ebitda = stmt.ebitda is not None and stmt.ebitda > 0

    def ratio(value: float | None, base: float | None, scale: float = 1.0) -> float | None:
        return round(value / base * scale, 2) if value is not None and base else None

    return {
        **row,
        "lpa": ratio(income, shares_bn),
        "vpa": ratio(stmt.equity_parent, shares_bn),
        "dpa_12m": ratio(stmt.dividends_paid, shares_bn),
        "pe_ratio": ratio(market_cap, income),
        "pb_ratio": ratio(market_cap, stmt.equity_parent),
        "dividend_yield_pct": ratio(stmt.dividends_paid, market_cap, 100.0),
        "payout_pct": ratio(stmt.dividends_paid, income, 100.0) if income > 0 else None,
        "roe_pct": ratio(income, stmt.equity_parent, 100.0) if stmt.equity_parent > 0 else None,
        "roic_pct": None,  # the annual report summary has no operating tax
        "net_margin_pct": ratio(stmt.net_income, stmt.revenue, 100.0),
        "ebitda_margin_pct": ratio(stmt.ebitda, stmt.revenue, 100.0),
        "debt_ebitda": ratio(stmt.net_debt, stmt.ebitda) if has_ebitda else None,
        "ev_ebitda": ratio(market_cap + stmt.net_debt, stmt.ebitda) if has_ebitda and stmt.net_debt is not None else None,
        "fundamentals_source": source,
    }


def _apply_fii_report(row: dict, price: float, fii: CvmFiiOfficialOut) -> None:
    if fii.vpa and fii.vpa > 0:
        row["vpa"] = round(fii.vpa, 2)
        row["pb_ratio"] = round(price / fii.vpa, 2)
        row["fundamentals_source"] = f"CVM {fii.reference_date[:7]}"
    if fii.vacancia_fisica_pct is not None:
        row["vacancy_pct"] = round(fii.vacancia_fisica_pct, 2)
    if fii.dividend_yield_mensal_pct is not None and fii.dividend_yield_mensal_pct > 0:
        row["dividend_yield_pct"] = round(fii.dividend_yield_mensal_pct * 12.0, 2)
