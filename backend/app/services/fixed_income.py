from datetime import date, timedelta
from functools import lru_cache
from typing import TYPE_CHECKING

from app.models import Asset, Transaction

if TYPE_CHECKING:
    from app.services.rate_history import RateHistory


def _easter_sunday(year: int) -> date:
    """Anonymous Gregorian algorithm (Meeus/Jones/Butcher) for Easter Sunday."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


@lru_cache(maxsize=128)
def _brazil_national_holidays(year: int) -> frozenset[date]:
    """ANBIMA / B3 Brazilian national banking holidays for a given year."""
    easter = _easter_sunday(year)
    holidays = {
        date(year, 1, 1),     # Confraternização Universal
        date(year, 4, 21),    # Tiradentes
        date(year, 5, 1),     # Dia do Trabalho
        date(year, 9, 7),     # Independência do Brasil
        date(year, 10, 12),   # Nossa Senhora Aparecida
        date(year, 11, 2),    # Finados
        date(year, 11, 15),   # Proclamação da República
        date(year, 12, 25),   # Natal
        easter - timedelta(days=48),  # Carnaval (segunda)
        easter - timedelta(days=47),  # Carnaval (terça)
        easter - timedelta(days=2),   # Sexta-Feira Santa
        easter + timedelta(days=60),  # Corpus Christi
    }
    if year >= 2024:
        holidays.add(date(year, 11, 20))  # Dia Nacional de Zumbi e da Consciência Negra
    return frozenset(holidays)


def count_business_days(start_date: date, end_date: date) -> int:
    """Count Brazilian ANBIMA business days (Mon-Fri excluding national holidays) in (start_date, end_date]."""
    if end_date <= start_date:
        return 0
    total_days = (end_date - start_date).days
    full_weeks, extra_days = divmod(total_days, 7)
    business_days = full_weeks * 5
    current = start_date + timedelta(days=full_weeks * 7)
    for _ in range(extra_days):
        current += timedelta(days=1)
        if current.weekday() < 5:
            business_days += 1

    # Subtract weekday ANBIMA national holidays falling in (start_date, end_date]
    for yr in range(start_date.year, end_date.year + 1):
        for hol in _brazil_national_holidays(yr):
            if start_date < hol <= end_date and hol.weekday() < 5:
                business_days -= 1

    return max(0, business_days)


def _accrual_factor(
    start_date: date,
    end_date: date,
    indexer: str,
    rate: float,
    cdi_annual: float,
    ipca_annual: float,
    rates: "RateHistory | None" = None,
) -> float:
    bdays = count_business_days(start_date, end_date)
    if bdays <= 0:
        return 1.0
    years = bdays / 252.0
    if indexer == "PRE":
        return (1.0 + rate / 100.0) ** years
    if indexer == "CDI":
        if rates is not None:
            return rates.cdi_factor(start_date, end_date, rate)
        cdi_daily = (1.0 + cdi_annual / 100.0) ** (1.0 / 252.0) - 1.0
        eff_daily = cdi_daily * (rate / 100.0)
        return (1.0 + eff_daily) ** bdays
    if indexer == "IPCA":
        if rates is not None:
            return rates.ipca_factor(start_date, end_date) * (1.0 + rate / 100.0) ** years
        return ((1.0 + ipca_annual / 100.0) ** years) * ((1.0 + rate / 100.0) ** years)
    return 1.0


def parse_maturity(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(raw.strip()[:10])
    except ValueError:
        return None


def rate_terms(asset: Asset) -> tuple[str, float]:
    indexer = (asset.rf_indexer or "CDI").upper()
    # Without a rate: 100% of CDI, or the index alone (a missing spread must not become 100% a year)
    default_rate = 100.0 if indexer == "CDI" else 0.0
    return indexer, default_rate if asset.rf_rate is None else float(asset.rf_rate)


def accrue(
    asset: Asset, start: date, end: date, cdi_annual: float, ipca_annual: float, rates: "RateHistory | None" = None
) -> float:
    """Growth factor of the asset between two dates."""
    return _accrual_factor(start, end, *rate_terms(asset), cdi_annual, ipca_annual, rates)


def open_lots(
    asset: Asset,
    transactions: list[Transaction],
    cdi_annual: float,
    ipca_annual: float,
    ref_date: date,
    rates: "RateHistory | None" = None,
) -> list[list]:
    """Purchases still held on ``ref_date`` as [trade_date, units, unit_cost_brl], after FIFO redemptions."""
    maturity_date = parse_maturity(asset.rf_maturity_date)
    lots: list[list] = []
    for tx in sorted(transactions, key=lambda t: (t.trade_date, t.id or 0)):
        if tx.trade_date > ref_date:
            continue
        if tx.tx_type == "buy":
            total_cost = (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate
            unit_cost = total_cost / tx.quantity if tx.quantity > 0 else 0.0
            lots.append([tx.trade_date, float(tx.quantity), unit_cost])
        elif tx.tx_type == "sell":
            # Redeem proportionally against each lot's ACCRUED value at the redemption date (FIFO)
            sell_date = min(tx.trade_date, maturity_date) if maturity_date else tx.trade_date
            redeem_brl = (tx.quantity * tx.unit_price) * tx.fx_rate
            for lot in lots:
                if redeem_brl <= 1e-9:
                    break
                if lot[1] <= 1e-9:
                    continue
                lot_principal = lot[1] * lot[2]
                lot_factor = accrue(asset, lot[0], sell_date, cdi_annual, ipca_annual, rates)
                lot_accrued = lot_principal * lot_factor
                if lot_accrued <= 1e-9:
                    continue
                if redeem_brl >= lot_accrued - 1e-9:
                    redeem_brl -= lot_accrued
                    lot[1] = 0.0
                else:
                    frac_removed = redeem_brl / lot_accrued
                    lot[1] *= (1.0 - frac_removed)
                    redeem_brl = 0.0
    return [lot for lot in lots if lot[1] > 1e-9]


def calculate_fixed_income_position(
    asset: Asset,
    transactions: list[Transaction],
    cdi_annual: float,
    ipca_annual: float,
    as_of: date | None = None,
    rates: "RateHistory | None" = None,
) -> tuple[float, float, float]:
    """
    Calculate (quantity, cost_basis_brl, current_value_brl) for a fixed income asset on the curve.

    Supports:
    - PRE: fixed annual rate (e.g. 12.5 -> 12.5% a.a.)
    - CDI: percentage of CDI (e.g. 105.0 -> 105% of CDI)
    - IPCA: IPCA + real annual spread (e.g. 6.5 -> IPCA + 6.5% a.a.)
    ``rates`` accrues with the official daily CDI and monthly IPCA; without it, today's annual rates apply to all days.
    Respects ANBIMA 252 business days, rf_rate=0.0, maturity cap, and FIFO redemption on accrued value.
    """
    ref_date = as_of or date.today()
    maturity_date = parse_maturity(asset.rf_maturity_date)
    eff_ref_date = min(ref_date, maturity_date) if maturity_date else ref_date

    lots = open_lots(asset, transactions, cdi_annual, ipca_annual, ref_date, rates)
    total_qty = 0.0
    total_cost = 0.0
    total_current = 0.0

    for lot_date, qty, unit_cost in lots:
        principal = qty * unit_cost
        factor = accrue(asset, lot_date, eff_ref_date, cdi_annual, ipca_annual, rates)
        total_qty += qty
        total_cost += principal
        total_current += principal * factor

    return total_qty, total_cost, total_current
