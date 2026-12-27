"""Transaction editing, asset validation and detection of unrecorded splits."""

from datetime import date, timedelta

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import HistoricalPrice, SplitEvent
from app.services import market_data


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def new_asset(client, ticker="WEGE3", cls="acoes_br", **extra):
    response = client.post("/api/assets", json={"ticker": ticker, "name": ticker, "asset_class": cls, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def body(kind, day, qty, price=0.0, **extra):
    return {"tx_type": kind, "trade_date": day, "quantity": qty, "unit_price": price, **extra}


def new_tx(client, asset, *args, **extra):
    response = client.post("/api/transactions", json={"asset_id": asset["id"], **body(*args, **extra)})
    assert response.status_code == 201, response.text
    return response.json()


# --- Editing transactions ------------------------------------------------------------------------------------


def test_edit_transaction_keeps_identity_and_updates_position(client):
    asset = new_asset(client)
    tx = new_tx(client, asset, "buy", "2025-01-10", 100, 30.0)
    edited = client.put(f"/api/transactions/{tx['id']}", json=body("buy", "2025-01-13", 120, 31.0, fees=5, notes="corrigida"))
    assert edited.status_code == 200
    data = edited.json()
    assert (data["id"], data["ticker"], data["total_brl"], data["notes"]) == (tx["id"], "WEGE3", 3725.0, "corrigida")
    (holding,) = client.get("/api/portfolio/summary").json()["holdings"]
    assert (holding["quantity"], holding["cost_basis_brl"]) == (120, 3725.0)


@pytest.mark.parametrize("change", [
    body("buy", "2025-01-10", 50, 30.0),  # leaves the later sale uncovered
    body("buy", "2025-03-10", 100, 30.0),  # moves the purchase after the sale
    body("dividend", "2025-01-10", 100, 30.0),  # removes the shares
    body("split", "2025-01-10", 2),
])
def test_edit_transaction_sequence(client, change):
    asset = new_asset(client)
    buy = new_tx(client, asset, "buy", "2025-01-10", 100, 30.0)
    new_tx(client, asset, "sell", "2025-02-10", 100, 35.0)
    before = client.get("/api/transactions").json()
    response = client.put(f"/api/transactions/{buy['id']}", json=change)
    assert response.status_code == 422 and "Saldo insuficiente" in response.json()["detail"]
    assert client.get("/api/transactions").json() == before


def test_edit_applies_the_same_rules_as_creation(client):
    asset = new_asset(client)
    tx = new_tx(client, asset, "buy", "2025-01-10", 100, 30.0)
    url = f"/api/transactions/{tx['id']}"
    future = (date.today() + timedelta(days=2)).isoformat()
    assert client.put(url, json=body("buy", future, 100, 30.0)).status_code == 422
    assert client.put(url, json=body("jcp", "2025-01-10", 100, 1.0, fees=101)).status_code == 422
    assert client.put(url, json=body("buy", "2025-01-10", 0, 30.0)).status_code == 422
    assert client.put(url, json=body("buy", "2025-01-10", 100, 30.0, fx_rate=5)).json()["fx_rate"] == 1.0
    assert client.put("/api/transactions/9999", json=body("buy", "2025-01-10", 1, 1.0)).status_code == 404


def test_edit_fixed_income_redemption_above_balance_is_refused(client):
    asset = new_asset(client, "CDB-1", "renda_fixa", rf_indexer="CDI", rf_rate=100)
    new_tx(client, asset, "buy", "2025-01-10", 1000, 1.0)
    sale = new_tx(client, asset, "sell", "2025-02-10", 500, 1.0)
    assert client.put(f"/api/transactions/{sale['id']}", json=body("sell", "2025-02-10", 5000, 1.0)).status_code == 422


# --- Editing assets ------------------------------------------------------------------------------------------


@pytest.mark.parametrize("change", [
    {"name": None}, {"name": "   "}, {"asset_class": None}, {"currency": None}, {"sector": None}, {"target_score": None},
    {"currency": "USD"}, {"rf_maturity_date": "31/12/2030"}, {"rf_maturity_date": "2030-02-31"}, {"last_price": 0},
])
def test_asset_patch_validation(client, change):
    asset = new_asset(client)
    assert client.patch(f"/api/assets/{asset['id']}", json=change).status_code == 422
    assert client.get("/api/assets").json() == [asset]


def test_asset_with_transactions_keeps_currency_and_kind(client):
    asset = new_asset(client, "AAPL", "internacional", currency="USD")
    new_tx(client, asset, "buy", "2025-01-10", 1, 200.0, fx_rate=6)
    url = f"/api/assets/{asset['id']}"
    assert client.patch(url, json={"currency": "BRL"}).status_code == 422
    assert client.patch(url, json={"asset_class": "renda_fixa", "currency": "BRL"}).status_code == 422
    assert client.patch(url, json={"name": " Apple Inc. ", "sector": " "}).json()["name"] == "Apple Inc."


def test_changing_class_updates_symbol_and_drops_fixed_income_terms(client):
    asset = new_asset(client, "CDB-1", "renda_fixa", rf_indexer="CDI", rf_rate=110, rf_maturity_date="2030-01-02")
    changed = client.patch(f"/api/assets/{asset['id']}", json={"asset_class": "acoes_br"}).json()
    assert (changed["rf_indexer"], changed["rf_rate"], changed["rf_maturity_date"]) == (None, None, None)
    assert changed["yahoo_symbol"] == "CDB-1.SA"


def test_custom_symbol_survives_other_edits(client):
    asset = new_asset(client, "XPTO3", yahoo_symbol="abcd3.sa")
    url = f"/api/assets/{asset['id']}"
    assert client.patch(url, json={"name": "Outro"}).json()["yahoo_symbol"] == "ABCD3.SA"
    assert client.patch(url, json={"yahoo_symbol": None}).json()["yahoo_symbol"] == "XPTO3.SA"


def test_bdr_uses_the_b3_symbol(client):
    assert new_asset(client, "AAPL34", "internacional", currency="BRL")["yahoo_symbol"] == "AAPL34.SA"
    assert new_asset(client, "MSFT", "internacional", currency="USD")["yahoo_symbol"] == "MSFT"


def test_new_stock_in_dollars_is_refused(client):
    payload = {"ticker": "WEGE3", "name": "WEG", "asset_class": "acoes_br", "currency": "USD"}
    assert client.post("/api/assets", json=payload).status_code == 422


# --- Unrecorded splits ---------------------------------------------------------------------------------------


def publish(db, symbol, day, factor):
    event = SplitEvent(symbol=symbol, event_date=date.fromisoformat(day), factor=factor)
    db.add(event)
    db.commit()
    return event


def missing(client):
    return [
        (e["ticker"], e["suggested_type"], e["suggested_quantity"])
        for e in client.get("/api/portfolio/corporate-events").json()
    ]


def test_missing_bonus_is_suggested_until_recorded(client, db):
    asset = new_asset(client, "ITUB4")
    new_tx(client, asset, "buy", "2025-02-10", 150, 32.5)
    publish(db, "ITUB4.SA", "2025-03-18", 1.1)
    publish(db, "ITUB4.SA", "2025-12-26", 1.03)
    assert missing(client) == [("ITUB4", "bonus", 15), ("ITUB4", "bonus", 4)]
    new_tx(client, asset, "bonus", "2025-03-25", 15, 0.0)  # credited days after the ex-date
    assert missing(client) == [("ITUB4", "bonus", 4)]
    new_tx(client, asset, "bonus", "2025-12-30", 4, 0.0)
    assert missing(client) == []


def test_missing_split_and_reverse_split(client, db):
    asset = new_asset(client, "MGLU3")
    new_tx(client, asset, "buy", "2024-01-10", 1000, 2.0)
    publish(db, "MGLU3.SA", "2024-05-27", 0.1)
    assert missing(client) == [("MGLU3", "split", 0.1)]
    new_tx(client, asset, "split", "2024-05-27", 0.1)
    assert missing(client) == []


def test_events_outside_the_holding_period_or_too_small_are_ignored(client, db):
    asset = new_asset(client, "WEGE3")
    new_tx(client, asset, "buy", "2024-01-10", 5, 30.0)
    publish(db, "WEGE3.SA", "2021-04-28", 2.0)  # before the purchase
    publish(db, "WEGE3.SA", "2024-01-10", 2.0)  # bought already ex-split
    publish(db, "WEGE3.SA", "2024-06-10", 1.1)  # half a share, paid in cash
    new_tx(client, asset, "sell", "2024-07-10", 5, 35.0)
    publish(db, "WEGE3.SA", "2024-08-10", 2.0)  # already sold
    assert missing(client) == []


def test_dismissed_event_does_not_return_after_a_refresh(client, db, monkeypatch):
    asset = new_asset(client, "WEGE3")
    new_tx(client, asset, "buy", "2024-01-10", 100, 30.0)
    history = market_data.YahooHistory([(date(2024, 6, 10), 15.0)], [(date(2024, 6, 10), 2.0)])
    monkeypatch.setattr(market_data, "_fetch_yahoo_price", lambda *a: None)
    monkeypatch.setattr(market_data, "_fetch_bcb_series_last", lambda *a: [])
    monkeypatch.setattr(market_data, "_fetch_bcb_series_dated", lambda *a: [])
    monkeypatch.setattr(market_data, "_fetch_yahoo_history", lambda *a: history)
    market_data.refresh_market_data(db)
    (event,) = client.get("/api/portfolio/corporate-events").json()
    assert client.post(f"/api/portfolio/corporate-events/{event['id']}/dismiss").status_code == 204
    market_data.refresh_market_data(db)
    assert missing(client) == []
    assert client.post("/api/portfolio/corporate-events/9999/dismiss").status_code == 404


def test_yahoo_split_events_are_parsed():
    result = {"events": {"splits": {"a": {"date": 1742302800, "numerator": 110.0, "denominator": 100.0}, "b": {"date": 1, "numerator": 1, "denominator": 0}}}}
    assert market_data._parse_yahoo_splits(result) == [(date(2025, 3, 18), 1.1)]
    assert market_data._parse_yahoo_splits({}) == []


# --- Price typed far from the market -------------------------------------------------------------------------


def quote(db, symbol, day, close):
    db.add(HistoricalPrice(symbol=symbol, price_date=date.fromisoformat(day), close_price=close))
    db.commit()


def test_price_far_from_the_quote_is_flagged(client, db):
    asset = new_asset(client, "ETH", "cripto", currency="USD")
    quote(db, "ETH-USD", "2026-12-21", 1485.67)
    wrong = new_tx(client, asset, "buy", "2026-12-21", 10, 3450.0, fx_rate=5.68)
    assert "US$ 3.450,00" in wrong["price_warning"] and "US$ 1.485,67" in wrong["price_warning"]
    assert client.get("/api/transactions").json()[0]["price_warning"] == wrong["price_warning"]
    fixed = client.put(f"/api/transactions/{wrong['id']}", json=body("buy", "2026-12-21", 10, 1490.0, fx_rate=5.68))
    assert fixed.json()["price_warning"] is None


def test_price_check_considers_later_splits_and_missing_quotes(client, db):
    asset = new_asset(client, "MGLU3")
    quote(db, "MGLU3.SA", "2024-01-10", 20.0)  # adjusted for the 10:1 reverse split of May
    quote(db, "MGLU3.SA", "2024-06-10", 12.0)
    publish(db, "MGLU3.SA", "2024-05-27", 0.1)
    assert new_tx(client, asset, "buy", "2024-01-12", 1000, 2.05)["price_warning"] is None
    assert new_tx(client, asset, "buy", "2024-03-10", 10, 99.0)["price_warning"] is None  # no quote near that day
    assert new_tx(client, asset, "dividend", "2024-01-12", 1000, 0.01)["price_warning"] is None
