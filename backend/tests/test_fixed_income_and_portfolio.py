from datetime import date
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.models import Asset, Transaction
from app.schemas import RebalanceRequest
from app.services.fixed_income import calculate_fixed_income_position, count_business_days
from app.services.portfolio import build_portfolio_summary
from app.services.rebalancer import simulate_rebalance


@pytest.fixture()
def empty_env():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    conn = engine.connect()
    Base.metadata.create_all(bind=conn)
    Session = sessionmaker(bind=conn)

    def override_get_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield TestClient(app), Session
    finally:
        app.dependency_overrides.clear()
        conn.close()


def test_anbima_business_days_count_excludes_brazilian_holidays():
    # 2025-01-02 (exclusive) to 2026-01-02 (inclusive): 261 weekdays - 9 weekday ANBIMA holidays = 252 DU
    assert count_business_days(date(2025, 1, 2), date(2026, 1, 2)) == 252
    # Good Friday 2025-04-18 and Tiradentes 2025-04-21 must not count
    assert count_business_days(date(2025, 4, 17), date(2025, 4, 21)) == 0
    # Consciência Negra 2025-11-20 (Thu) must not count
    assert count_business_days(date(2025, 11, 19), date(2025, 11, 20)) == 0


def test_fixed_income_zero_rate_maturity_cap_and_fifo_partial_redemption():
    # 1) rf_rate = 0.0 must accrue 0% (NOT fallback to 100%!)
    rf_zero = Asset(
        id=1, ticker="RF0", name="RF Zero", asset_class="renda_fixa",
        currency="BRL", rf_indexer="CDI", rf_rate=0.0,
    )
    tx0 = Transaction(
        id=1, asset_id=1, tx_type="buy", trade_date=date(2025, 1, 2),
        quantity=1000.0, unit_price=1.0, fees=0.0, fx_rate=1.0,
    )
    _, _, val0 = calculate_fixed_income_position(
        rf_zero, [tx0], cdi_annual=12.0, ipca_annual=4.5, as_of=date(2026, 1, 2)
    )
    assert val0 == pytest.approx(1000.0, abs=0.01)

    # 2) Accrual stops at rf_maturity_date
    rf_mat = Asset(
        id=2, ticker="CDB-MAT", name="CDB Vencido", asset_class="renda_fixa",
        currency="BRL", rf_indexer="PRE", rf_rate=12.0, rf_maturity_date="2025-07-02",
    )
    _, _, val_at_mat = calculate_fixed_income_position(
        rf_mat, [tx0], cdi_annual=12.0, ipca_annual=4.5, as_of=date(2025, 7, 2)
    )
    _, _, val_after_mat = calculate_fixed_income_position(
        rf_mat, [tx0], cdi_annual=12.0, ipca_annual=4.5, as_of=date(2026, 6, 1)
    )
    assert val_after_mat == pytest.approx(val_at_mat, abs=0.01)

    # 3) Partial FIFO redemption of R$ 1000 when position is worth R$ 1120 leaves R$ 120 remaining!
    rf_cdi = Asset(
        id=3, ticker="CDB100", name="CDB 100%", asset_class="renda_fixa",
        currency="BRL", rf_indexer="CDI", rf_rate=100.0,
    )
    tx_sell = Transaction(
        id=2, asset_id=3, tx_type="sell", trade_date=date(2026, 1, 2),
        quantity=1000.0, unit_price=1.0, fees=0.0, fx_rate=1.0,
    )
    qty_rem, cost_rem, cur_rem = calculate_fixed_income_position(
        rf_cdi, [tx0, tx_sell], cdi_annual=12.0, ipca_annual=4.5, as_of=date(2026, 1, 2)
    )
    assert cur_rem == pytest.approx(120.0, abs=0.5)
    assert cost_rem > 100.0
    assert qty_rem > 100.0


def test_oversell_rejected_and_delete_buy_guard(empty_env):
    client, _ = empty_env
    a = client.post(
        "/api/assets",
        json={
            "ticker": "TEST3", "name": "Test SA", "asset_class": "acoes_br",
            "currency": "BRL", "sector": "Tech", "target_score": 10.0, "last_price": 20.0,
        },
    ).json()

    buy = client.post(
        "/api/transactions",
        json={
            "asset_id": a["id"], "tx_type": "buy", "trade_date": "2025-02-01",
            "quantity": 100, "unit_price": 10.0, "fees": 0.0, "fx_rate": 1.0,
        },
    )
    assert buy.status_code == 201

    # Selling more than held -> 422
    bad_sell = client.post(
        "/api/transactions",
        json={
            "asset_id": a["id"], "tx_type": "sell", "trade_date": "2025-05-01",
            "quantity": 150, "unit_price": 15.0, "fees": 0.0, "fx_rate": 1.0,
        },
    )
    assert bad_sell.status_code == 422

    # Valid partial sell -> 201
    ok_sell = client.post(
        "/api/transactions",
        json={
            "asset_id": a["id"], "tx_type": "sell", "trade_date": "2025-05-01",
            "quantity": 60, "unit_price": 15.0, "fees": 0.0, "fx_rate": 1.0,
        },
    )
    assert ok_sell.status_code == 201

    # Deleting the original buy while sell exists -> 422
    del_buy = client.delete(f"/api/transactions/{buy.json()['id']}")
    assert del_buy.status_code == 422


def test_rebalancer_respects_min_order_and_flags_missing_price(empty_env):
    _, Session = empty_env
    db = Session()
    a1 = Asset(
        ticker="ZERO3", name="Sem Preço", asset_class="acoes_br",
        currency="BRL", sector="Tech", target_score=10.0, last_price=None,
    )
    db.add(a1)
    db.commit()

    summ = build_portfolio_summary(db)

    # Contribution below min_order_brl even with 1 remaining asset -> 0 allocated
    reb_small = simulate_rebalance(summ, RebalanceRequest(contribution_brl=50.0, min_order_brl=200.0))
    assert reb_small.allocated_brl == 0.0
    assert reb_small.unallocated_brl == 50.0
    assert reb_small.suggestions == []

    # Contribution above min_order_brl flags price_missing=True
    reb_ok = simulate_rebalance(summ, RebalanceRequest(contribution_brl=500.0, min_order_brl=100.0))
    assert len(reb_ok.suggestions) == 1
    assert reb_ok.suggestions[0].price_missing is True
    db.close()


def test_empty_portfolio_endpoints_and_clean_risk_alert(empty_env):
    client, _ = empty_env
    assert client.get("/api/portfolio/summary").json()["asset_count"] == 0
    assert client.get("/api/portfolio/performance").json()["series"] == []
    assert client.get("/api/portfolio/dividends").json()["total_received_brl"] == 0.0

    risk = client.get("/api/portfolio/risk").json()
    assert len(risk["alerts"]) == 1
    assert risk["alerts"][0]["level"] == "info"
    assert "sem posições" in risk["alerts"][0]["title"].lower()
