"""Income tax and IOF of fixed income: what is left after a redemption, and how two offers compare.

Rules:
- Lei 11.033/2004, art. 1: 22.5% up to 180 days, 20% up to 360, 17.5% up to 720 and 15% above, on the gain only.
- Decreto 6.306/2007, annex: IOF takes part of the gain of redemptions before 30 days; the income tax applies to the rest.
- Lei 15.588/2026, arts. 36 to 40: LCI, LCA, CRI, CRA and LIG pay 5% when issued from 2027 on. Those issued and paid up to
  31/12/2026 stay exempt until maturity, even when resold.
The tax is withheld at source, so it never becomes a DARF.
"""

from datetime import date, timedelta
import re
import unicodedata

from sqlalchemy.orm import Session, selectinload

from app.models import Asset
from app.schemas import (
    FixedIncomeCompareRequest,
    FixedIncomeCompareResponse,
    FixedIncomeItemOut,
    FixedIncomeOfferOut,
    FixedIncomeReportOut,
    RedemptionOut,
)
from app.services.fixed_income import accrue, count_business_days, open_lots, parse_maturity, rate_terms
from app.services.market_data import get_indicators_dict
from app.services.rate_history import RateHistory, load_rate_history

BRACKETS = ((180, 0.225), (360, 0.20), (720, 0.175))
LONG_TERM_RATE = 0.15
IOF_SHARE = (
    0.96, 0.93, 0.90, 0.86, 0.83, 0.80, 0.76, 0.73, 0.70, 0.66, 0.63, 0.60, 0.56, 0.53, 0.50,
    0.46, 0.43, 0.40, 0.36, 0.33, 0.30, 0.26, 0.23, 0.20, 0.16, 0.13, 0.10, 0.06, 0.03, 0.0,
)  # share of the gain, from day 1 to day 30
LETTERS_TAXED_FROM = date(2027, 1, 1)
LETTERS_RATE = 0.05

_LETTERS = re.compile(r"(?<![A-Z])(LCI|LCA|CRI|CRA|LIG)(?![A-Z])|LETRA (DE CREDITO (IMOB|DO AGRO)|IMOBILIARIA GARANTIDA)|RECEBIVEIS")
_EXEMPT = re.compile(r"INCENTIVAD|POUPANCA|LETRA HIPOTECARIA")


def infer_tax_kind(ticker: str, name: str) -> str:
    text = unicodedata.normalize("NFD", f"{ticker} {name}".upper()).encode("ascii", "ignore").decode()
    if _EXEMPT.search(text):
        return "isento"
    return "letra" if _LETTERS.search(text) else "regressivo"


def tax_kind(asset: Asset) -> str:
    return asset.rf_tax or infer_tax_kind(asset.ticker, asset.name)


def income_tax_rate(kind: str, bought_on: date, days: int) -> float:
    if kind == "isento":
        return 0.0
    if kind == "letra":
        # The purchase date stands for the issue date: a paper bought before 2027 was issued before 2027
        return LETTERS_RATE if bought_on >= LETTERS_TAXED_FROM else 0.0
    return next((rate for limit, rate in BRACKETS if days <= limit), LONG_TERM_RATE)


def iof_share(kind: str, days: int) -> float:
    if kind != "regressivo" or days >= len(IOF_SHARE):
        return 0.0
    return IOF_SHARE[max(days, 1) - 1]


def redemption_taxes(kind: str, bought_on: date, sold_on: date, gain: float) -> tuple[float, float]:
    """(IOF, income tax) in BRL."""
    if gain <= 0:
        return 0.0, 0.0
    days = (sold_on - bought_on).days
    iof = gain * iof_share(kind, days)
    return iof, (gain - iof) * income_tax_rate(kind, bought_on, days)


def _redeem(asset: Asset, lots: list[tuple[date, float]], day: date, cdi: float, ipca: float, rates: RateHistory) -> RedemptionOut:
    kind = tax_kind(asset)
    gross = iof = tax = 0.0
    for bought_on, principal in lots:
        value = principal * accrue(asset, bought_on, day, cdi, ipca, rates)
        lot_iof, lot_tax = redemption_taxes(kind, bought_on, day, value - principal)
        gross, iof, tax = gross + value, iof + lot_iof, tax + lot_tax
    return RedemptionOut(
        date=day, gross_brl=round(gross, 2), iof_brl=round(iof, 2), tax_brl=round(tax, 2), net_brl=round(gross - iof - tax, 2)
    )


def _next_bracket(kind: str, lots: list[tuple[date, float]], day: date, maturity: date | None) -> tuple[date | None, float | None]:
    """First day on which some lot starts to pay a lower rate."""
    if kind != "regressivo":
        return None, None
    rates = [rate for _, rate in BRACKETS[1:]] + [LONG_TERM_RATE]
    changes = [
        (bought_on + timedelta(days=limit + 1), rate * 100.0)
        for bought_on, _ in lots
        for (limit, _), rate in zip(BRACKETS, rates)
        if bought_on + timedelta(days=limit + 1) > day
    ]
    change = min(changes, default=(None, None))
    return (None, None) if change[0] is None or (maturity and change[0] > maturity) else change


def build_fixed_income_report(db: Session, today: date | None = None) -> FixedIncomeReportOut:
    today = today or date.today()
    values, _, _ = get_indicators_dict(db)
    cdi, ipca = values["CDI_ANNUAL"], values["IPCA_ANNUAL"]
    rates = load_rate_history(db, cdi, ipca)
    items: list[FixedIncomeItemOut] = []
    assets = db.query(Asset).options(selectinload(Asset.transactions)).filter(Asset.asset_class == "renda_fixa").order_by(Asset.ticker)
    for asset in assets:
        lots = [
            (day, units * unit_cost)
            for day, units, unit_cost in open_lots(asset, asset.transactions, cdi, ipca, today, rates)
            if units * unit_cost > 0.005
        ]
        if not lots:
            continue
        maturity = parse_maturity(asset.rf_maturity_date)
        now = _redeem(asset, lots, min(today, maturity) if maturity else today, cdi, ipca, rates)
        cost = sum(principal for _, principal in lots)
        taxable = now.gross_brl - cost - now.iof_brl
        change_on, change_rate = _next_bracket(tax_kind(asset), lots, today, maturity)
        items.append(FixedIncomeItemOut(
            asset_id=asset.id, ticker=asset.ticker, name=asset.name,
            rf_indexer=rate_terms(asset)[0], rf_rate=rate_terms(asset)[1], rf_maturity_date=maturity,
            tax_kind=tax_kind(asset), tax_informed=asset.rf_tax is not None,  # type: ignore[arg-type]
            cost_brl=round(cost, 2), today=now,
            tax_rate_pct=round(now.tax_brl / taxable * 100.0, 2) if taxable > 0.005 else 0.0,
            next_rate_on=change_on, next_rate_pct=change_rate,
            at_maturity=_redeem(asset, lots, maturity, cdi, ipca, rates) if maturity and maturity > today else None,
        ))
    return FixedIncomeReportOut(
        items=items,
        gross_brl=round(sum(i.today.gross_brl for i in items), 2),
        taxes_brl=round(sum(i.today.iof_brl + i.today.tax_brl for i in items), 2),
        net_brl=round(sum(i.today.net_brl for i in items), 2),
        cdi_annual_pct=round(cdi, 2), ipca_annual_pct=round(ipca, 2),
    )


def compare_offers(db: Session, payload: FixedIncomeCompareRequest) -> FixedIncomeCompareResponse:
    """Same amount and term for every offer, with today's CDI and IPCA until the end."""
    values, _, _ = get_indicators_dict(db)
    cdi, ipca = values["CDI_ANNUAL"], values["IPCA_ANNUAL"]
    start, end = payload.start_date, payload.end_date
    days, business_days = (end - start).days, max(1, count_business_days(start, end))
    cdi_daily = (1.0 + cdi / 100.0) ** (1.0 / 252.0) - 1.0
    cdb_keeps = (1.0 - iof_share("regressivo", days)) * (1.0 - income_tax_rate("regressivo", start, days))

    offers: list[FixedIncomeOfferOut] = []
    for offer in payload.offers:
        terms = Asset(ticker="", name="", rf_indexer=offer.rf_indexer, rf_rate=offer.rf_rate)
        gross = payload.amount_brl * accrue(terms, start, end, cdi, ipca, None)
        iof, tax = redemption_taxes(offer.tax_kind, start, end, gross - payload.amount_brl)
        net = gross - iof - tax
        net_gain = net / payload.amount_brl - 1.0
        # % of CDI that a CDB must pay to leave the same net amount
        same_cdb = (1.0 + net_gain / cdb_keeps) ** (1.0 / business_days) - 1.0
        offers.append(FixedIncomeOfferOut(
            **offer.model_dump(), gross_brl=round(gross, 2), iof_brl=round(iof, 2), tax_brl=round(tax, 2), net_brl=round(net, 2),
            tax_rate_pct=round(income_tax_rate(offer.tax_kind, start, days) * 100.0, 2),
            net_annual_pct=round(((1.0 + net_gain) ** (252.0 / business_days) - 1.0) * 100.0, 2),
            equivalent_cdb_pct=round(same_cdb / cdi_daily * 100.0, 1) if cdi_daily > 0 else None,
        ))
    best = max(range(len(offers)), key=lambda i: offers[i].net_brl)
    tie = all(abs(o.net_brl - offers[best].net_brl) < 0.01 for o in offers)
    return FixedIncomeCompareResponse(
        days=days, offers=offers, best_index=None if tie else best, cdi_annual_pct=round(cdi, 2), ipca_annual_pct=round(ipca, 2)
    )
