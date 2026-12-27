"""Monthly tax closing: tax withheld by brokers, DARFs, payments and late charges.

Rules:
- Lei 11.033/2004, art. 2: brokers withhold 0.005% of sales (waived up to R$ 1.00 in the month). It reduces the tax of the
  month, then of the following months; what is left at the end of the year goes to the annual return.
- Day trade: 1% of the positive result of the day is withheld. It is only used here against day-trade tax.
- Lei 9.430/1996, art. 68: a DARF under R$ 10 is not issued; the amount joins the next month of the same code.
- Lei 9.430/1996, art. 61: late payments owe 0.33% a day (up to 20%) plus Selic from the month after the due date
  until the month before the payment, and 1% in the month of the payment.
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy.orm import Session

from app.models import HistoricalPrice, TaxPayment, TaxWithholding
from app.schemas import DarfMonthOut, LateChargesOut, MonthlyTaxRowOut, TaxPaymentOut, WithheldMonthOut
from app.services.fiscal import last_business_day_of_next_month
from app.services.rate_history import RateHistory

SELIC_SYMBOL = "BCB:SELIC"
MIN_DARF_BRL = 10.0
COMMON_WITHHOLDING_RATE = 0.00005
DAY_TRADE_WITHHOLDING_RATE = 0.01
WITHHOLDING_WAIVER_BRL = 1.0
FINE_PER_DAY = 0.0033
MAX_FINE = 0.20
PAYMENT_MONTH_INTEREST = 0.01
B3_CODE, CRYPTO_CODE = "6015", "4600"
CENT = 0.005


def _next_month(day: date) -> date:
    return date(day.year + day.month // 12, day.month % 12 + 1, 1)


class LateCharges:
    """Fine and interest, with the monthly Selic published by the Central Bank."""

    def __init__(self, selic: Mapping[tuple[int, int], float], rates: RateHistory) -> None:
        self._selic = selic
        self._rates = rates  # the CDI follows the Selic and fills months not downloaded yet

    def compute(self, principal: float, due: date, paid_on: date) -> LateChargesOut:
        days = max(0, (paid_on - due).days)
        if days == 0:
            return LateChargesOut(days_late=0, fine_brl=0.0, interest_brl=0.0, total_brl=round(principal, 2))
        interest = 0.0
        month = _next_month(due)
        if month <= paid_on:
            interest = PAYMENT_MONTH_INTEREST
            while month < paid_on.replace(day=1):
                interest += self._month_rate(month)
                month = _next_month(month)
        fine_brl = round(principal * min(MAX_FINE, FINE_PER_DAY * days), 2)
        interest_brl = round(principal * interest, 2)
        return LateChargesOut(
            days_late=days,
            fine_brl=fine_brl,
            interest_brl=interest_brl,
            total_brl=round(principal + fine_brl + interest_brl, 2),
        )

    def _month_rate(self, month: date) -> float:
        official = self._selic.get((month.year, month.month))
        return official / 100.0 if official is not None else self._rates.cdi_factor(month, _next_month(month)) - 1.0


def load_late_charges(db: Session, rates: RateHistory) -> LateCharges:
    rows = db.query(HistoricalPrice.price_date, HistoricalPrice.close_price).filter(HistoricalPrice.symbol == SELIC_SYMBOL)
    return LateCharges({(d.year, d.month): float(v) for d, v in rows}, rates)


@dataclass
class _Tax:
    common: float = 0.0
    day_trade: float = 0.0
    crypto: float = 0.0
    common_sales: float = 0.0
    has_b3_sales: bool = False


@dataclass
class Closing:
    darfs: list[DarfMonthOut] = field(default_factory=list)
    withheld: list[WithheldMonthOut] = field(default_factory=list)
    withheld_used_brl: float = 0.0  # in the reference year
    withheld_left_brl: float = 0.0  # at the end of the reference year
    paid_brl: float = 0.0  # principal of the DARFs of the reference year
    open_brl: float = 0.0  # up to the reference year, late or not
    overdue_brl: float = 0.0
    overdue_count: int = 0


def _tax_by_month(rows: Iterable[MonthlyTaxRowOut]) -> dict[str, _Tax]:
    out: dict[str, _Tax] = defaultdict(_Tax)
    for r in rows:
        month = out[r.month]
        if r.regime == "cripto_br":
            month.crypto += r.tax_due_brl
            continue
        month.has_b3_sales = True
        if r.regime == "day_trade":
            month.day_trade += r.tax_due_brl
        else:
            month.common += r.tax_due_brl
            month.common_sales += r.gross_sales_brl
    return out


def close_months(
    rows: list[MonthlyTaxRowOut],
    day_trade_gains: Mapping[str, float],
    withholdings: Mapping[str, TaxWithholding],
    payments: Iterable[TaxPayment],
    charges: LateCharges,
    ref_year: int,
    today: date,
) -> Closing:
    """``rows`` must cover every month up to the reference year; ``day_trade_gains`` sums the positive days."""
    taxes = _tax_by_month(rows)
    paid: dict[tuple[str, str], list[TaxPayment]] = defaultdict(list)
    for p in payments:
        paid[(p.month, p.darf_code)].append(p)

    closing = Closing()
    carried: dict[str, float] = defaultdict(float)
    credit_common = credit_day_trade = 0.0
    credit_year = 0
    months = {*taxes, *withholdings, *(m for m, _ in paid)}

    for ym in sorted(m for m in months if int(m[:4]) <= ref_year):
        year = int(ym[:4])
        if year != credit_year:
            credit_common = credit_day_trade = 0.0  # the balance of December went to the annual return
            credit_year = year
        tax = taxes.get(ym) or _Tax()
        informed = withholdings.get(ym)
        if informed is not None:
            credit_common += informed.common_brl
            credit_day_trade += informed.day_trade_brl
        used_common = min(credit_common, tax.common)
        used_day_trade = min(credit_day_trade, tax.day_trade)
        credit_common -= used_common
        credit_day_trade -= used_day_trade
        used = round(used_common + used_day_trade, 2)

        for code, gross, withheld in ((B3_CODE, tax.common + tax.day_trade, used), (CRYPTO_CODE, tax.crypto, 0.0)):
            entries = paid.get((ym, code), [])
            if gross < CENT and not entries:
                continue
            darf = _darf(ym, code, gross, withheld, carried, entries, charges, today)
            if darf.status != "em_apuracao":
                closing.open_brl += darf.open_brl
            if darf.status == "vencido":
                closing.overdue_brl += darf.open_brl
                closing.overdue_count += 1
            if year == ref_year:
                closing.darfs.append(darf)
                closing.paid_brl += darf.paid_brl

        if year == ref_year:
            closing.withheld_used_brl += used
            closing.withheld_left_brl = credit_common + credit_day_trade
            if tax.has_b3_sales or informed is not None:
                closing.withheld.append(
                    _withheld_month(ym, tax, day_trade_gains.get(ym, 0.0), informed, used, credit_common + credit_day_trade)
                )

    for name in ("withheld_used_brl", "withheld_left_brl", "paid_brl", "open_brl", "overdue_brl"):
        setattr(closing, name, round(getattr(closing, name), 2))
    return closing


def _darf(
    ym: str, code: str, gross: float, withheld: float, carried: dict[str, float],
    entries: list[TaxPayment], charges: LateCharges, today: date,
) -> DarfMonthOut:
    previous = carried[code]
    total = round(previous + gross - withheld, 2)
    payable = total if total >= MIN_DARF_BRL else 0.0
    paid_brl = round(sum(p.principal_brl for p in entries), 2)
    # An amount under R$ 10 waits for the next month, unless it was paid anyway together with another DARF
    carried[code] = 0.0 if payable else round(max(0.0, total - paid_brl), 2)
    open_brl = round(max(0.0, payable - paid_brl), 2)
    due = last_business_day_of_next_month(ym)

    if paid_brl > (payable or total) + CENT:
        status = "pago_a_maior"
    elif payable and open_brl < CENT:
        status = "pago"
    elif payable == 0.0:
        status = "acumulado" if total >= CENT else "compensado"
    elif ym >= today.strftime("%Y-%m"):
        status = "em_apuracao"
    elif today > due:
        status = "vencido"
    else:
        status = "a_pagar"

    return DarfMonthOut(
        month=ym,
        darf_code=code,
        tax_brl=round(gross, 2),
        withheld_used_brl=withheld,
        carried_in_brl=round(previous, 2),
        payable_brl=payable,
        due_date=due,
        status=status,  # type: ignore[arg-type]
        paid_brl=paid_brl,
        open_brl=open_brl,
        late_charges=charges.compute(open_brl, due, today) if status == "vencido" else None,
        payments=[TaxPaymentOut.model_validate(p) for p in sorted(entries, key=lambda p: (p.paid_on, p.id))],
    )


def _withheld_month(
    ym: str, tax: _Tax, day_trade_gain: float, informed: TaxWithholding | None, used: float, balance: float
) -> WithheldMonthOut:
    common = round(tax.common_sales * COMMON_WITHHOLDING_RATE, 2)
    return WithheldMonthOut(
        month=ym,
        informed=informed is not None,
        common_brl=informed.common_brl if informed else 0.0,
        day_trade_brl=informed.day_trade_brl if informed else 0.0,
        estimated_common_brl=common if common > WITHHOLDING_WAIVER_BRL else 0.0,
        estimated_day_trade_brl=round(day_trade_gain * DAY_TRADE_WITHHOLDING_RATE, 2),
        used_brl=used,
        balance_brl=round(balance, 2),
    )
