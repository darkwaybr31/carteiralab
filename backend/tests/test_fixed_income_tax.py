"""Net value of fixed income: brackets, IOF, exempt papers and Lei 15.588/2026."""

from contextlib import closing
from datetime import date, timedelta
import sqlite3

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.migrations import MIGRATIONS, prepare_database
from app.models import Asset, MarketIndicator, Transaction
from app.schemas import FixedIncomeCompareRequest
from app.services.fixed_income_tax import (
    build_fixed_income_report,
    compare_offers,
    income_tax_rate,
    infer_tax_kind,
    redemption_taxes,
)
from app.services.home import build_home
from app.services.portfolio import build_portfolio_summary

BUY = date(2026, 3, 2)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    for key, value in (("CDI_ANNUAL", 10.0), ("IPCA_ANNUAL", 4.0), ("USD_BRL", 5.0)):
        session.add(MarketIndicator(key=key, value=value, source="test"))
    session.commit()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, **fields):
    fields = {"rf_indexer": "PRE", "rf_rate": 12.0, **fields}
    asset = Asset(ticker=ticker, name=ticker, asset_class="renda_fixa", currency="BRL", **fields)
    db.add(asset)
    db.flush()
    for kind, day, amount in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=amount, unit_price=1.0))
    db.commit()
    return asset


@pytest.mark.parametrize(
    "days,rate", [(1, 0.225), (180, 0.225), (181, 0.20), (360, 0.20), (361, 0.175), (720, 0.175), (721, 0.15), (5000, 0.15)]
)
def test_brackets_change_on_the_exact_day(days, rate):
    assert income_tax_rate("regressivo", BUY, days) == rate


@pytest.mark.parametrize("days,iof,tax", [(1, 96.0, 0.9), (15, 50.0, 11.25), (29, 3.0, 21.825), (30, 0.0, 22.5), (400, 0.0, 17.5)])
def test_iof_comes_before_the_income_tax(days, iof, tax):
    assert redemption_taxes("regressivo", BUY, BUY + timedelta(days=days), 100.0) == pytest.approx((iof, tax))


def test_letters_are_exempt_until_2026_and_pay_5_percent_after():
    for bought_on, tax in ((date(2026, 12, 31), 0.0), (date(2027, 1, 1), 5.0)):
        for days in (10, 1000):  # neither the term nor IOF matters
            assert redemption_taxes("letra", bought_on, bought_on + timedelta(days=days), 100.0) == pytest.approx((0.0, tax))
    assert redemption_taxes("isento", date(2027, 5, 3), date(2027, 5, 10), 100.0) == (0.0, 0.0)
    assert redemption_taxes("regressivo", BUY, BUY + timedelta(days=90), -10.0) == (0.0, 0.0)  # a loss pays nothing


@pytest.mark.parametrize(
    "ticker,name,kind",
    [("LCI-BANCO", "x", "letra"), ("LCA123", "x", "letra"), ("X1", "Letra de Crédito do Agronegócio", "letra"), ("CRA019", "x", "letra"),
     ("CDB-X", "CDB Banco Critério", "regressivo"), ("TESOURO-SELIC", "Tesouro Selic", "regressivo"), ("ALCANCE", "Fundo Alcance", "regressivo"),
     ("DEB1", "Debênture incentivada", "isento"), ("P", "Poupança", "isento")],
)
def test_tax_kind_from_the_name(ticker, name, kind):
    assert infer_tax_kind(ticker, name) == kind


def test_each_purchase_has_its_own_bracket(db):
    today = BUY + timedelta(days=200)
    add(db, "CDB", ("buy", BUY, 1000), ("buy", BUY + timedelta(days=150), 1000))
    [item] = build_fixed_income_report(db, today).items
    old = 1000 * (1.12 ** (139 / 252) - 1)  # 200 days: 20%
    new = 1000 * (1.12 ** (35 / 252) - 1)  # 50 days: 22.5%
    assert item.today.gross_brl == pytest.approx(2000 + old + new, abs=0.02)
    assert item.today.tax_brl == pytest.approx(old * 0.20 + new * 0.225, abs=0.02)
    assert item.today.net_brl == pytest.approx(item.today.gross_brl - item.today.tax_brl, abs=0.01)
    assert (item.next_rate_on, item.next_rate_pct) == (BUY + timedelta(days=150 + 181), 20.0)
    assert (item.tax_kind, item.tax_informed) == ("regressivo", False)


def test_redemption_takes_the_oldest_purchase_first(db):
    add(db, "CDB", ("buy", BUY, 1000), ("buy", BUY + timedelta(days=100), 500), ("sell", BUY + timedelta(days=100), 1100))
    [item] = build_fixed_income_report(db, BUY + timedelta(days=120)).items
    assert item.cost_brl == pytest.approx(500 - (1100 - 1000 * 1.12 ** (68 / 252)), abs=0.5)


def test_gross_matches_the_portfolio_and_the_rest_is_ignored(db):
    start = date.today() - timedelta(days=100)
    add(db, "CDB", ("buy", start, 1000))
    add(db, "VENDIDO", ("buy", start, 1000), ("sell", start, 1000))
    report = build_fixed_income_report(db)
    assert [i.ticker for i in report.items] == ["CDB"]
    assert report.gross_brl == pytest.approx(build_portfolio_summary(db).total_value_brl, abs=0.01)
    assert report.net_brl == pytest.approx(report.gross_brl - report.taxes_brl, abs=0.01)


def test_value_stops_at_maturity_and_the_home_shows_the_net(db):
    today = date.today()
    add(db, "CDB-A", ("buy", today - timedelta(days=400), 1000), rf_maturity_date=(today - timedelta(days=30)).isoformat())
    add(db, "LCI-B", ("buy", today - timedelta(days=100), 1000), rf_maturity_date=(today + timedelta(days=10)).isoformat())
    matured, letter = build_fixed_income_report(db).items
    assert matured.at_maturity is None and matured.today.date == today - timedelta(days=30)
    assert matured.tax_rate_pct == pytest.approx(17.5, abs=0.01)  # 370 days
    assert letter.at_maturity.net_brl == letter.at_maturity.gross_brl > letter.today.gross_brl
    home = build_home(db)
    assert [t.amount_brl for t in home.tasks if t.kind == "vencimento"] == [matured.today.net_brl]
    assert [e.amount_brl for e in home.events if e.kind == "vencimento"] == [letter.at_maturity.net_brl]


def offer(indexer, rate, kind):
    return {"rf_indexer": indexer, "rf_rate": rate, "tax_kind": kind}


def compare(db, start, end, *offers):
    return compare_offers(db, FixedIncomeCompareRequest(amount_brl=10_000, start_date=start, end_date=end, offers=list(offers)))


def test_comparison_by_hand(db):
    start, end = date(2026, 1, 2), date(2028, 1, 3)  # 731 days: 15%
    out = compare(db, start, end, offer("CDI", 100, "regressivo"), offer("CDI", 90, "letra"), offer("PRE", 10, "regressivo"))
    cdb, lci, pre = out.offers
    assert out.days == 731 and out.best_index == 1
    assert cdb.gross_brl == pytest.approx(pre.gross_brl, abs=0.05)  # 100% of a 10% CDI
    assert cdb.net_brl == pytest.approx(cdb.gross_brl - (cdb.gross_brl - 10_000) * 0.15, abs=0.01)
    assert cdb.equivalent_cdb_pct == pytest.approx(100.0, abs=0.1)
    assert (lci.tax_brl, lci.net_brl) == (0.0, lci.gross_brl) and lci.equivalent_cdb_pct > 100


def test_the_new_law_changes_the_winner(db):
    offers = offer("CDI", 100, "regressivo"), offer("CDI", 88, "letra")
    before = compare(db, date(2026, 12, 30), date(2029, 1, 10), *offers)
    after = compare(db, date(2027, 1, 4), date(2029, 1, 10), *offers)
    assert (before.best_index, after.best_index) == (1, 0)
    assert after.offers[1].tax_rate_pct == 5.0


def test_equivalent_rate_gives_the_same_net(db):
    start, end = date(2026, 3, 2), date(2026, 3, 20)  # with IOF
    [first, letter] = compare(db, start, end, offer("CDI", 100, "regressivo"), offer("CDI", 90, "letra")).offers
    same = compare(db, start, end, offer("CDI", min(letter.equivalent_cdb_pct, 500), "regressivo"), offer("CDI", 90, "letra")).offers
    assert first.iof_brl > 0 and same[0].net_brl == pytest.approx(same[1].net_brl, abs=0.05)


def test_api_saves_the_tax_kind_and_refuses_bad_input(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        client = TestClient(app)
        body = {"ticker": "CDB-X", "name": "CDB X", "asset_class": "renda_fixa", "rf_indexer": "CDI", "rf_rate": 100, "rf_tax": "isento"}
        asset = client.post("/api/assets", json=body).json()
        assert asset["rf_tax"] == "isento"
        assert client.patch(f"/api/assets/{asset['id']}", json={"rf_tax": None}).json()["rf_tax"] is None
        assert client.patch(f"/api/assets/{asset['id']}", json={"rf_tax": "outro"}).status_code == 422
        stock = client.post("/api/assets", json={"ticker": "AAAA3", "name": "A", "asset_class": "acoes_br", "rf_tax": "letra"}).json()
        assert stock["rf_tax"] is None
        assert client.get("/api/fixed-income").json()["items"] == []
        offers = [offer("CDI", 100, "regressivo"), offer("CDI", 90, "letra")]
        bad = {"amount_brl": 1000, "start_date": "2027-01-04", "end_date": "2027-01-04", "offers": offers}
        assert client.post("/api/fixed-income/compare", json=bad).status_code == 422
        assert client.post("/api/fixed-income/compare", json={**bad, "end_date": "2028-01-04"}).status_code == 200
    finally:
        app.dependency_overrides.clear()


def test_migration_adds_the_column_and_keeps_the_rows(tmp_path):
    path = tmp_path / "carteira.db"
    prepare_database(path)
    with closing(sqlite3.connect(path)) as conn:  # back to the previous version
        conn.execute("ALTER TABLE assets DROP COLUMN rf_tax")
        conn.execute("ALTER TABLE transactions DROP COLUMN broker")  # version 4
        conn.execute(
            "INSERT INTO assets (ticker, name, asset_class, currency, sector, target_score, price_source, created_at) "
            "VALUES ('CDB', 'CDB', 'renda_fixa', 'BRL', 'x', 5, 'seed', '2026-01-01')"
        )
        conn.execute("PRAGMA user_version = 2")
        conn.commit()
    backups = []
    assert prepare_database(path, before_upgrade=lambda conn: backups.append(1)) == MIGRATIONS[-1].version >= 3
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("SELECT ticker, rf_tax FROM assets").fetchall() == [("CDB", None)]
    assert backups == [1]
