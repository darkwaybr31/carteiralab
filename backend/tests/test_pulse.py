"""Last session and recent line of each asset of the portfolio."""

from datetime import date, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import Asset, HistoricalPrice, Transaction
from app.services.pulse import LINE_POINTS, build_pulse

TODAY = date(2026, 12, 28)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def hold(db, ticker, closes, quantity=10, last_day=date(2026, 12, 23), sold=False, asset_class="acoes_br"):
    asset = Asset(ticker=ticker, name=ticker, asset_class=asset_class, currency="BRL", sector="Geral", target_score=5, last_price=closes[-1])
    db.add(asset)
    db.flush()
    db.add(Transaction(asset_id=asset.id, tx_type="buy", trade_date=date(2026, 1, 5), quantity=quantity, unit_price=1.0, fees=0, fx_rate=1))
    if sold:
        db.add(Transaction(asset_id=asset.id, tx_type="sell", trade_date=date(2026, 2, 5), quantity=quantity, unit_price=1.0, fees=0, fx_rate=1))
    for i, close in enumerate(reversed(closes)):
        db.add(HistoricalPrice(symbol=f"{ticker}.SA", price_date=last_day - timedelta(days=i), close_price=close))
    db.commit()


def test_change_and_effect_by_hand(db):
    hold(db, "AAAA3", [8.0, 10.0, 11.0])  # +10%; 110 now, 100 before
    hold(db, "BBBB3", [50.0, 45.0])  # -10%; 450 now, 500 before
    pulse = build_pulse(db, TODAY)
    assert {a.ticker: (a.change_pct, a.line_change_pct) for a in pulse.assets} == {"AAAA3": (10.0, 37.5), "BBBB3": (-10.0, -10.0)}
    assert pulse.effect_brl == -40.0 and pulse.effect_pct == -6.67  # 560 now, 600 before
    assert pulse.day == date(2026, 12, 23)


def test_sold_short_history_and_old_sessions_are_left_out(db):
    hold(db, "AAAA3", [10.0, 11.0])
    hold(db, "SOLD3", [10.0, 20.0], sold=True)
    hold(db, "ONLY3", [10.0])
    hold(db, "OLDD3", [10.0, 20.0], last_day=date(2026, 12, 1))  # still has a line, but is not part of the day
    pulse = build_pulse(db, TODAY)
    assert {a.ticker for a in pulse.assets} == {"AAAA3", "OLDD3"} and pulse.effect_brl == 10.0


def test_long_line_keeps_the_ends(db):
    hold(db, "AAAA3", [float(n) for n in range(1, 81)])
    (asset,) = build_pulse(db, TODAY).assets
    assert len(asset.line) == LINE_POINTS and asset.line[0] == 1.0 and asset.line[-1] == 80.0


def test_empty_portfolio(db):
    pulse = build_pulse(db, TODAY)
    assert (pulse.day, pulse.effect_brl, pulse.assets) == (None, None, [])
