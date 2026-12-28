"""Broker of each transaction: position by institution, bulk fill, import and reconciliation with B3."""

from datetime import date, timedelta

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Asset, Transaction
from app.schemas import B3ImportCommitRequest, BrokerFillRequest
from app.services import b3_reconciliation
from app.services.b3_importer import commit_b3_import, preview_b3_import
from app.services.b3_reconciliation import reconcile_b3_position
from app.services.brokers import build_broker_report, fill_missing_brokers, known_broker, quantity_by_broker, rename_broker, same_broker
from app.services.portfolio import build_portfolio_summary
from app.services.taxes_br import build_tax_report

START = date(2026, 1, 5)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, cls="acoes_br", price=10.0, **fields):
    """txs: (type, days after START, quantity, unit price, broker)"""
    asset = Asset(ticker=ticker, name=ticker, asset_class=cls, currency="BRL", last_price=price, **fields)
    db.add(asset)
    db.flush()
    for kind, days, qty, unit, broker in txs:
        db.add(Transaction(
            asset_id=asset.id, tx_type=kind, trade_date=START + timedelta(days=days), quantity=qty, unit_price=unit, broker=broker
        ))
    db.commit()
    return asset


@pytest.mark.parametrize("a,b,same", [
    ("XP", "XP INVESTIMENTOS CCTVM S/A", True), ("Itaú", "ITAU CORRETORA DE VALORES S/A", True),
    ("BTG Pactual", "BANCO BTG PACTUAL S/A", True), ("Inter", "INTER DTVM LTDA", True), ("Rico", "XP INVESTIMENTOS CCTVM S/A", False),
    ("XP", "CLEAR CORRETORA - GRUPO XP", False), ("NU INVEST CORRETORA", "NU INVESTIMENTOS S.A.", True), ("Banco", "Corretora", False),
])
def test_same_broker_with_other_spelling(a, b, same):
    assert same_broker(a, b) is same and same_broker(b, a) is same


def test_known_spelling_is_reused():
    assert known_broker("xp", ["XP"]) == "XP"
    assert known_broker("XP INVESTIMENTOS CCTVM S/A", ["XP"]) == "XP INVESTIMENTOS CCTVM S/A"  # typed by hand: only the same text
    assert known_broker("XP INVESTIMENTOS CCTVM S/A", ["XP"], loose=True) == "XP"
    assert known_broker("", ["XP"]) is None


def test_split_and_bonus_reach_every_broker(db):
    asset = add(db, "AAAA3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 300, 10, "Inter"), ("split", 10, 2, 0, None),
                ("bonus", 20, 80, 0, None), ("sell", 30, 50, 10, "XP"), ("dividend", 31, 400, 1, "XP"))
    assert quantity_by_broker(asset.transactions, START + timedelta(days=60)) == {"XP": 170.0, "Inter": 660.0}
    assert quantity_by_broker(asset.transactions, START + timedelta(days=5)) == {"XP": 100.0, "Inter": 300.0}


def test_sale_at_the_wrong_broker_shows_up_as_negative(db):
    asset = add(db, "AAAA3", ("buy", 0, 100, 10, "XP"), ("sell", 5, 40, 12, "Inter"))
    assert quantity_by_broker(asset.transactions, date.today()) == {"XP": 100.0, "Inter": -40.0}


def test_report_adds_up_to_the_portfolio(db):
    add(db, "AAAA3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 50, 10, None))
    add(db, "CDB", ("buy", 0, 1000, 1, "Inter"), ("buy", 1, 500, 1, "XP"), cls="renda_fixa", rf_indexer="PRE", rf_rate=10.0)
    add(db, "VENDIDA3", ("buy", 0, 10, 10, "XP"), ("sell", 1, 10, 10, "XP"))
    report = build_broker_report(db)
    assert [b.broker for b in report.brokers] == ["XP", "Inter", None] and report.names == ["Inter", "XP"]
    assert sum(b.value_brl for b in report.brokers) == pytest.approx(build_portfolio_summary(db).total_value_brl, abs=0.03)
    assert sum(b.weight_pct for b in report.brokers) == pytest.approx(100, abs=0.02)
    assert {p.ticker for p in report.brokers[0].positions} == {"AAAA3", "CDB"}
    assert [(m.ticker, m.transactions) for m in report.missing] == [("AAAA3", 1)]


def test_fill_only_touches_what_is_missing(db):
    a = add(db, "AAAA3", ("buy", 0, 100, 10, None), ("buy", 1, 50, 10, "Inter"), ("split", 2, 2, 0, None))
    b = add(db, "BBBB3", ("buy", 0, 100, 10, None))
    assert fill_missing_brokers(db, BrokerFillRequest(broker="  inter ", asset_ids=[a.id])) == 1
    db.expire_all()
    assert [t.broker for t in a.transactions] == ["Inter", "Inter", None]  # a split belongs to no broker
    assert b.transactions[0].broker is None


def test_rename_merges_two_spellings(db):
    add(db, "AAAA3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 50, 10, "XP INVESTIMENTOS CCTVM S/A"))
    assert rename_broker(db, "XP INVESTIMENTOS CCTVM S/A", "xp") == 1
    assert build_broker_report(db).names == ["XP"]


def test_broker_does_not_change_price_or_tax(db):
    txs = [("buy", 0, 1000, 20), ("buy", 3, 1000, 30), ("sell", 40, 1500, 50)]
    add(db, "AAAA3", *[(*t, None) for t in txs])
    add(db, "BBBB3", *[(*t, broker) for t, broker in zip(txs, ("XP", "Inter", "XP"))])
    first, second = build_portfolio_summary(db).holdings
    assert (first.quantity, first.avg_price_native, first.pnl_brl) == (second.quantity, second.avg_price_native, second.pnl_brl)
    rows = {p.ticker: p for p in build_tax_report(db, year=2026).irpf_positions}
    assert rows["AAAA3"].total_cost_brl == rows["BBBB3"].total_cost_brl > 0


NEGOTIATION = (
    "Data do Negócio;Tipo de Movimentação;Mercado;Prazo/Vencimento;Instituição;Código de Negociação;Quantidade;Preço;Valor\n"
    "10/03/2026;Compra;Mercado à Vista;-;XP INVESTIMENTOS CCTVM S/A;WEGE3;10;R$ 50,00;R$ 500,00\n"
    "11/03/2026;Compra;Mercado à Vista;-;INTER DTVM LTDA;WEGE3;5;R$ 50,00;R$ 250,00\n"
)


def test_import_brings_the_broker_with_the_name_already_in_use(db):
    add(db, "AAAA3", ("buy", 0, 100, 10, "XP"))
    preview = preview_b3_import(db, "negociacao.csv", NEGOTIATION.encode())
    assert [r.broker for r in preview.rows] == ["XP", "INTER DTVM LTDA"]
    commit_b3_import(db, B3ImportCommitRequest(rows=preview.rows))
    assert build_broker_report(db).names == ["INTER DTVM LTDA", "XP"]
    again = preview_b3_import(db, "negociacao.csv", NEGOTIATION.encode())
    assert again.duplicate_rows == 2


def reconcile(db, monkeypatch, *lines):
    rows = [["Produto", "Instituição", "Código de Negociação", "Quantidade"], *[["X - X", inst, code, qty] for inst, code, qty in lines]]
    monkeypatch.setattr(b3_reconciliation, "read_xlsx_sheets", lambda raw: [("Acoes", rows)])
    return {r.ticker: r for r in reconcile_b3_position(db, "posicao-2026-06-30.xlsx", b"PK").rows}


def test_reconciliation_by_broker(db, monkeypatch):
    add(db, "AAAA3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 50, 10, "Inter"))
    add(db, "BBBB3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 50, 10, "Inter"))
    add(db, "CCCC3", ("buy", 0, 100, 10, "XP"), ("buy", 1, 50, 10, None))
    add(db, "DDDD3", ("buy", 0, 100, 10, "XP"))
    xp, inter = "XP INVESTIMENTOS CCTVM S/A", "INTER DTVM LTDA"
    rows = reconcile(
        db, monkeypatch, (xp, "AAAA3", 100), (inter, "AAAA3", 50), (xp, "BBBB3", 150), (xp, "CCCC3", 150), (inter, "DDDD3", 90)
    )
    assert (rows["AAAA3"].status, rows["AAAA3"].by_broker) == ("ok", [])
    assert rows["BBBB3"].status == "corretora"
    assert [(b.broker, b.b3_quantity, b.app_quantity) for b in rows["BBBB3"].by_broker] == [("XP", 150, 100), ("Inter", 0, 50)]
    assert rows["BBBB3"].institutions == ["XP"]  # the name already in use, not the one B3 prints
    assert rows["CCCC3"].status == "ok"  # one purchase has no broker: nothing to compare
    assert (rows["DDDD3"].status, rows["DDDD3"].by_broker) == ("quantidade", [])  # the total comes first


def test_api(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        client = TestClient(app)
        asset = add(db, "AAAA3", ("buy", 0, 100, 10, "XP"))
        body = {"asset_id": asset.id, "tx_type": "buy", "trade_date": "2026-02-02", "quantity": 1, "unit_price": 10, "broker": "  xp  "}
        tx = client.post("/api/transactions", json=body).json()
        assert tx["broker"] == "XP"
        edited = client.put(f"/api/transactions/{tx['id']}", json={**body, "broker": " "}).json()
        assert edited["broker"] is None
        assert client.post("/api/transactions", json={**body, "broker": "x" * 61}).status_code == 422
        assert client.post("/api/brokers/fill", json={"broker": " ", "asset_ids": [asset.id]}).status_code == 422
        assert client.post("/api/brokers/fill", json={"broker": "Inter", "asset_ids": [asset.id]}).json() == {"updated": 1}
        assert client.post("/api/brokers/rename", json={"old": "nada", "new": "XP"}).status_code == 404
        assert {b["broker"] for b in client.get("/api/brokers").json()["brokers"]} == {"XP", "Inter"}
    finally:
        app.dependency_overrides.clear()
