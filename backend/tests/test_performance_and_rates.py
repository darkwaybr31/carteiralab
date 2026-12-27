"""Return scenarios with known answers, and accrual with the official CDI and IPCA series."""

from datetime import date, timedelta
import json

import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Asset, HistoricalPrice, Transaction
from app.services import market_data
from app.services.fixed_income import calculate_fixed_income_position
from app.services.performance import _compute_daily_performance_core, build_portfolio_performance, compute_xirr
from app.services.portfolio import build_portfolio_summary
from app.services.rate_history import CDI_SYMBOL, RateHistory
from app.services.risk import build_risk_analysis

TODAY = date.today()


def weekday(days_ago: int) -> date:
    day = TODAY - timedelta(days=days_ago)
    while day.weekday() > 4:
        day -= timedelta(days=1)
    return day


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, price=10.0, cls="acoes_br", **extra):
    asset = Asset(ticker=ticker, name=ticker, asset_class=cls, currency="BRL", last_price=price, yahoo_symbol=f"{ticker}.SA", **extra)
    db.add(asset)
    db.flush()
    for kind, day, qty, unit, *fees in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=unit, fees=fees[0] if fees else 0.0))
    db.commit()
    return asset


def quotes(db, symbol, price_at, start, end=TODAY):
    day = start
    while day <= end:
        if day.weekday() < 5:
            db.add(HistoricalPrice(symbol=symbol, price_date=day, close_price=price_at(day)))
        day += timedelta(days=1)
    db.commit()


def twr(db, period="all"):
    return build_portfolio_performance(db, period).metrics.portfolio_return_pct


def largest_move(db):
    cotas = [r["cota"] for r in _compute_daily_performance_core(db)[0]]
    return max(abs(b / a - 1.0) for a, b in zip(cotas, cotas[1:]))


# --- Splits and bonuses --------------------------------------------------------------------------------------


@pytest.mark.parametrize("factor", [2.0, 0.1])
@pytest.mark.parametrize("with_history", [True, False])
def test_twr_ignores_splits(db, factor, with_history):
    start, split = weekday(400), weekday(200)
    adjusted = 100.0 / factor
    add(db, "WEGE3", ("buy", start, 100, 100.0), ("split", split, factor, 0.0), price=adjusted)
    if with_history:
        quotes(db, "WEGE3.SA", lambda d: adjusted, start - timedelta(days=30))
    assert twr(db) == pytest.approx(0.0, abs=0.05)
    if with_history:
        assert largest_move(db) < 1e-9
        assert all(r["value"] == pytest.approx(10_000.0) for r in _compute_daily_performance_core(db)[0])


def test_twr_ignores_bonus_shares(db):
    start = weekday(400)
    add(db, "ITSA4", ("buy", start, 100, 11.0), ("bonus", weekday(200), 10, 0.0), price=10.0)
    quotes(db, "ITSA4.SA", lambda d: 10.0, start - timedelta(days=30))
    assert twr(db) == pytest.approx(0.0, abs=0.01)


def test_split_after_the_last_cached_quote_does_not_double_the_value(db):
    start, last_quote, split = weekday(100), weekday(20), weekday(10)
    add(db, "WEGE3", ("buy", start, 100, 100.0), ("split", split, 2, 0.0), price=50.0)
    quotes(db, "WEGE3.SA", lambda d: 100.0, start - timedelta(days=30), last_quote)  # not adjusted yet
    assert twr(db) == pytest.approx(0.0, abs=0.01)


def test_split_after_a_history_that_starts_late_keeps_one_price_basis(db):
    start, first_quote, last_quote, split = weekday(200), weekday(120), weekday(20), weekday(10)
    add(db, "WEGE3", ("buy", start, 100, 100.0), ("split", split, 2, 0.0), price=50.0)
    quotes(db, "WEGE3.SA", lambda d: 100.0, first_quote, last_quote)
    assert twr(db) == pytest.approx(0.0, abs=0.01) and largest_move(db) < 0.05


# --- Cash flows ----------------------------------------------------------------------------------------------


@pytest.mark.parametrize("sold", [50, 100])
def test_twr_withdrawals_do_not_inflate_the_return(db, sold):
    start, exit_day = weekday(400), weekday(100)
    add(db, "WEGE3", ("buy", start, 100, 10.0), ("sell", exit_day, sold, 11.0), price=11.0)
    quotes(db, "WEGE3.SA", lambda d: 11.0 if d >= exit_day else 10.0, start - timedelta(days=30))
    assert twr(db) == pytest.approx(10.0, abs=0.01)


def test_first_day_gain_counts_in_twr_xirr_and_first_month(db):
    start = weekday(400)
    add(db, "WEGE3", ("buy", start, 100, 10.0), price=11.0)
    quotes(db, "WEGE3.SA", lambda d: 11.0, start - timedelta(days=30))
    report = build_portfolio_performance(db)
    assert report.metrics.portfolio_return_pct == pytest.approx(10.0, abs=0.01)
    assert report.metrics.xirr_annual_pct == pytest.approx(9.1, abs=0.2)
    assert report.monthly_returns[0].return_pct == pytest.approx(10.0, abs=0.01)
    build_risk_analysis(db)


def test_later_window_starts_from_the_previous_close(db):
    start = weekday(400)
    add(db, "WEGE3", ("buy", start, 100, 10.0), price=11.0)
    quotes(db, "WEGE3.SA", lambda d: 11.0, start - timedelta(days=30))
    metrics = build_portfolio_performance(db, "3m").metrics
    assert metrics.portfolio_return_pct == 0.0 and metrics.xirr_annual_pct == pytest.approx(0.0, abs=0.01)


def test_day_trade_from_an_empty_portfolio(db):
    day = weekday(30)
    add(db, "PETR4", ("buy", day, 100, 10.0), ("sell", day, 100, 10.5), price=10.0)
    assert twr(db) == pytest.approx(5.0, abs=0.01)


def test_large_daily_moves_are_not_capped(db):
    start, jump = weekday(100), weekday(50)
    add(db, "BTC", ("buy", start, 1, 100.0), price=160.0, cls="cripto")
    quotes(db, "BTC.SA", lambda d: 160.0 if d >= jump else 100.0, start - timedelta(days=30))
    assert twr(db) == pytest.approx(60.0, abs=0.01)


def test_history_before_purchase_does_not_create_a_one_day_gain(db):
    start, first_quote = weekday(1100), weekday(730)
    add(db, "WEGE3", ("buy", start, 100, 20.0), price=40.0)
    quotes(db, "WEGE3.SA", lambda d: 40.0, first_quote)
    metrics = build_portfolio_performance(db).metrics
    assert metrics.portfolio_return_pct == pytest.approx(100.0, abs=0.1)
    assert metrics.data_mode == "mixed"  # part of the curve is estimated
    assert largest_move(db) < 0.10


def test_xirr_reports_heavy_losses():
    assert compute_xirr([(date(2024, 1, 1), -100), (date(2025, 1, 1), 3)]) == pytest.approx(-97.0, abs=0.1)


# --- CDI and IPCA --------------------------------------------------------------------------------------------


CDI = [(date(2025, 1, 2), 0.05), (date(2025, 1, 3), 0.05), (date(2025, 1, 6), 0.04)]


def rates(cdi=(), ipca=()):
    return RateHistory(cdi, ipca, cdi_annual=10.0, ipca_annual=5.0)


def test_cdi_factor_uses_each_daily_rate():
    history = rates(CDI)
    assert history.cdi_factor(date(2025, 1, 2), date(2025, 1, 7)) == pytest.approx(1.0005**2 * 1.0004)
    assert history.cdi_factor(date(2025, 1, 2), date(2025, 1, 6), 110.0) == pytest.approx(1.00055**2)
    assert history.cdi_factor(date(2025, 1, 4), date(2025, 1, 6)) == 1.0  # weekend


def test_cdi_factor_extends_the_nearest_known_rate_outside_the_series():
    history = rates(CDI)
    assert history.cdi_factor(date(2025, 1, 6), date(2025, 1, 9)) == pytest.approx(1.0004**3)
    assert history.cdi_factor(date(2024, 12, 30), date(2025, 1, 2)) == pytest.approx(1.0005**2)
    daily = 1.10 ** (1 / 252)
    assert rates().cdi_factor(date(2025, 1, 2), date(2025, 1, 7)) == pytest.approx(daily**3)


def test_ipca_factor_uses_monthly_values_and_pro_rata():
    history = rates(ipca=[(date(2025, 1, 1), 1.0), (date(2025, 2, 1), 2.0)])
    assert history.ipca_factor(date(2025, 1, 1), date(2025, 3, 1)) == pytest.approx(1.01 * 1.02)
    split = history.ipca_factor(date(2025, 1, 1), date(2025, 1, 15)) * history.ipca_factor(date(2025, 1, 15), date(2025, 2, 1))
    assert split == pytest.approx(1.01)
    assert history.ipca_factor(date(2025, 3, 1), date(2026, 3, 1)) == pytest.approx(1.05, abs=0.002)


def test_fixed_income_uses_the_cached_series(db):
    start = weekday(60)
    asset = add(db, "CDB-1", ("buy", start, 1000, 1.0), cls="renda_fixa", rf_indexer="CDI", rf_rate=100.0)
    before = build_portfolio_summary(db).total_value_brl
    quotes(db, CDI_SYMBOL, lambda d: 0.2, start)
    after = build_portfolio_summary(db).total_value_brl
    days = db.query(HistoricalPrice).filter(HistoricalPrice.price_date < TODAY).count()
    assert after == pytest.approx(1000 * 1.002**days, abs=0.01) and after > before
    # The value of a past day must not depend on today's rate
    position = [
        calculate_fixed_income_position(asset, asset.transactions, annual, 5.0, as_of=weekday(30), rates=RateHistory(
            [(start, 0.05), (TODAY, 0.05)], [], annual, 5.0))[2]
        for annual in (5.0, 15.0)
    ]
    assert position[0] == position[1]


def test_performance_benchmark_matches_the_series_without_holidays(db):
    start = weekday(365)
    add(db, "WEGE3", ("buy", start, 100, 10.0))
    days = [start + timedelta(days=i) for i in range((TODAY - start).days)]
    published = [d for d in days if d.weekday() < 5 and d.day != 15]  # day 15 plays the holiday
    db.add_all(HistoricalPrice(symbol=CDI_SYMBOL, price_date=d, close_price=0.05) for d in published)
    db.commit()
    expected = (1.0005 ** len(published) - 1) * 100
    assert build_portfolio_performance(db).metrics.cdi_return_pct == pytest.approx(expected, abs=0.06)


# --- Data sources --------------------------------------------------------------------------------------------


def test_bcb_series_are_read_by_date_in_blocks_of_ten_years():
    windows = []

    def handler(request):
        assert "ultimos" not in request.url.path
        params = request.url.params
        windows.append((params["dataInicial"], params["dataFinal"]))
        if len(windows) == 2:
            return httpx.Response(503)
        return httpx.Response(200, text=json.dumps([{"data": params["dataInicial"], "valor": "0.05"}]))

    start = TODAY - timedelta(days=365 * 25)
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        points = market_data._fetch_bcb_series_dated(client, 12, start)
    assert len(windows) == 3 and points[0] == (start, 0.05) and len(points) == 2  # a failed block keeps the others


def test_refresh_downloads_history_since_the_first_transaction(db, monkeypatch):
    first = date(2019, 3, 11)
    add(db, "WEGE3", ("buy", first, 100, 10.0))
    asked = {}
    monkeypatch.setattr(market_data, "catalog_symbols", lambda: [])
    monkeypatch.setattr(market_data, "_fetch_yahoo_price", lambda *a: None)
    monkeypatch.setattr(market_data, "_fetch_bcb_series_last", lambda *a: [])
    monkeypatch.setattr(market_data, "_fetch_bcb_series_dated", lambda c, code, start: asked.setdefault(code, start) and [])
    monkeypatch.setattr(market_data, "_fetch_yahoo_history", lambda c, symbol, start: asked.setdefault(symbol, start) and market_data.YahooHistory([], []))
    market_data.refresh_market_data(db)
    assert {12, 433, "WEGE3.SA", "^BVSP"} <= set(asked) and all(start < first for start in asked.values())
