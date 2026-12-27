"""Accrual factors from the official CDI (daily) and IPCA (monthly) series.

Where the cached series has no data (offline use, days not published yet), the annual indicator fills the gap.
"""

from bisect import bisect_left
from calendar import monthrange
from collections.abc import Sequence
from datetime import date, timedelta
from functools import lru_cache

from sqlalchemy.orm import Session

from app.models import HistoricalPrice
from app.services.fixed_income import count_business_days

CDI_SYMBOL = "BCB:CDI"
IPCA_SYMBOL = "BCB:IPCA"
ONE_DAY = timedelta(days=1)
IPCA_BASE_YEAR = 1970

Points = Sequence[tuple[date, float]]


def _business_days(start: date, end: date) -> int:
    """Business days in [start, end): a daily rate accrues from its own day to the next one."""
    return count_business_days(start - ONE_DAY, end - ONE_DAY)


@lru_cache(maxsize=1024)
def _month_business_days(year: int, month: int) -> int:
    first = date(year, month, 1)
    return _business_days(first, first + timedelta(days=monthrange(year, month)[1]))


class RateHistory:
    """``cdi`` holds (day, % per day) and ``ipca`` holds (first day of month, % in the month)."""

    def __init__(self, cdi: Points, ipca: Points, cdi_annual: float, ipca_annual: float) -> None:
        self._cdi_dates = [d for d, _ in cdi]
        self._cdi_daily = [v / 100.0 for _, v in cdi]
        self._cdi_fallback = (1.0 + cdi_annual / 100.0) ** (1.0 / 252.0) - 1.0
        self._ipca = {(d.year, d.month): v / 100.0 for d, v in ipca}
        self._ipca_annual = ipca_annual / 100.0
        self._cumulative: dict[float, list[float]] = {}
        self._month_openings = [1.0]
        self._ipca_by_day: dict[date, float] = {}

    def cdi_factor(self, start: date, end: date, pct_of_cdi: float = 100.0) -> float:
        if end <= start:
            return 1.0
        share = pct_of_cdi / 100.0
        dates = self._cdi_dates
        if not dates:
            return (1.0 + self._cdi_fallback * share) ** _business_days(start, end)

        cumulative = self._cumulative.get(share)
        if cumulative is None:
            cumulative = [1.0]
            for rate in self._cdi_daily:
                cumulative.append(cumulative[-1] * (1.0 + rate * share))
            self._cumulative[share] = cumulative
        factor = cumulative[bisect_left(dates, end)] / cumulative[bisect_left(dates, start)]

        first, after_last = dates[0], dates[-1] + ONE_DAY
        if start < first:
            factor *= (1.0 + self._cdi_daily[0] * share) ** _business_days(start, min(end, first))
        if end > after_last:
            factor *= (1.0 + self._cdi_daily[-1] * share) ** _business_days(max(start, after_last), end)
        return factor

    def ipca_factor(self, start: date, end: date) -> float:
        """Monthly IPCA spread evenly over the business days of each month."""
        return self._ipca_index(end) / self._ipca_index(start) if end > start else 1.0

    def _month_factor(self, year: int, month: int, days: int) -> float:
        monthly = self._ipca.get((year, month))
        if monthly is None:
            return (1.0 + self._ipca_annual) ** (days / 252.0)
        return (1.0 + monthly) ** (days / _month_business_days(year, month))

    def _ipca_index(self, day: date) -> float:
        """Index at the start of ``day``; month openings are computed once, on first use."""
        cached = self._ipca_by_day.get(day)
        if cached is None:
            position = (day.year - IPCA_BASE_YEAR) * 12 + day.month - 1
            while len(self._month_openings) <= position:
                year, month = divmod(len(self._month_openings) - 1, 12)
                year, month = year + IPCA_BASE_YEAR, month + 1
                growth = self._month_factor(year, month, _month_business_days(year, month))
                self._month_openings.append(self._month_openings[-1] * growth)
            days = _business_days(day.replace(day=1), day)
            cached = self._month_openings[position] * self._month_factor(day.year, day.month, days)
            self._ipca_by_day[day] = cached
        return cached


def load_rate_history(db: Session, cdi_annual: float, ipca_annual: float) -> RateHistory:
    def points(symbol: str) -> list[tuple[date, float]]:
        rows = (
            db.query(HistoricalPrice.price_date, HistoricalPrice.close_price)
            .filter(HistoricalPrice.symbol == symbol)
            .order_by(HistoricalPrice.price_date)
            .all()
        )
        return [(d, float(v)) for d, v in rows]

    return RateHistory(points(CDI_SYMBOL), points(IPCA_SYMBOL), cdi_annual, ipca_annual)
