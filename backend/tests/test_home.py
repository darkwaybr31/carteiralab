"""Tasks and calendar of the home screen."""

from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import AlertRule, Asset, InvestmentDecisionLog, SplitEvent, TaxPayment, Transaction
from app.services import home, taxes_br
from app.services.fiscal import last_business_day_of_next_month
from app.services.home import build_home

TODAY = date.today()


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    # An inactive rule keeps the default ones out of the way
    session.add(AlertRule(ticker=None, rule_type="weight_above", threshold=99.0, label="x", is_active=False))
    session.commit()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, cls="acoes_br", updated=timedelta(0), **fields):
    asset = Asset(
        ticker=ticker, name=ticker, asset_class=cls, currency="BRL", last_price=10.0, yahoo_symbol=f"{ticker}.SA",
        price_updated_at=None if updated is None else datetime.now(timezone.utc) - updated, **fields,
    )
    db.add(asset)
    db.flush()
    for kind, day, qty, price in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=price))
    db.commit()
    return asset


def freeze(monkeypatch, day):
    class Fixed(date):
        @classmethod
        def today(cls):
            return cls(day.year, day.month, day.day)

    monkeypatch.setattr(home, "date", Fixed)
    monkeypatch.setattr(taxes_br, "date", Fixed)


def tasks(db, kind):
    return [t for t in build_home(db).tasks if t.kind == kind]


def test_empty_portfolio_asks_for_nothing(db):
    out = build_home(db)
    assert out.tasks == [] and out.events == []


def test_quotes_get_old_after_a_long_weekend(db):
    add(db, "AAAA3", ("buy", TODAY, 10, 10.0), updated=timedelta(days=2, hours=20))
    assert tasks(db, "cotacao") == []
    add(db, "BBBB3", ("buy", TODAY, 10, 10.0), updated=timedelta(days=4))
    add(db, "CCCC3", ("buy", TODAY, 10, 10.0), updated=None)
    add(db, "DDDD3", ("buy", TODAY - timedelta(5), 10, 10.0), ("sell", TODAY, 10, 10.0), updated=None)  # closed
    [task] = tasks(db, "cotacao")
    assert "BBBB3" in task.detail and "CCCC3" in task.detail and "AAAA3" not in task.detail and "DDDD3" not in task.detail


SALE = [("buy", date(2025, 1, 6), 1000, 20.0), ("sell", date(2025, 11, 10), 1000, 50.0)]  # gain of 30,000: DARF of 4,500


@pytest.mark.parametrize(
    "day,severity,title",
    [(date(2025, 12, 10), "atencao", "Pagar DARF 6015 de 11/2025"), (date(2025, 12, 29), "urgente", "Pagar DARF 6015 de 11/2025"),
     (date(2026, 2, 10), "urgente", "DARF 6015 de 11/2025 está vencido")],
)
def test_darf_task_follows_the_due_date(db, monkeypatch, day, severity, title):
    add(db, "AAAA3", *SALE)
    freeze(monkeypatch, day)
    [task] = tasks(db, "darf")
    assert (task.severity, task.title) == (severity, title)
    assert task.date == last_business_day_of_next_month("2025-11")
    late = "vencido" in title
    assert (task.amount_brl > 4500.0) if late else (task.amount_brl == 4500.0)
    assert len([e for e in build_home(db).events if e.kind == "darf"]) == (0 if late else 1)


def test_december_darf_shows_up_in_january(db, monkeypatch):
    add(db, "AAAA3", SALE[0], ("sell", date(2025, 12, 10), 1000, 50.0))
    freeze(monkeypatch, date(2025, 12, 31))
    assert tasks(db, "darf") == []
    [event] = [e for e in build_home(db).events if e.kind == "darf"]
    assert event.estimated and event.amount_brl == 4500.0  # the month is not over
    freeze(monkeypatch, date(2026, 1, 12))
    assert [t.title for t in tasks(db, "darf")] == ["Pagar DARF 6015 de 12/2025"]


def test_paid_darf_leaves_and_older_ones_are_summed(db, monkeypatch):
    add(db, "AAAA3", *SALE)
    freeze(monkeypatch, date(2028, 3, 10))
    [task] = tasks(db, "darf")
    assert task.title == "DARFs vencidos de anos anteriores" and task.amount_brl == 4500.0
    db.add(TaxPayment(month="2025-11", darf_code="6015", paid_on=date(2025, 12, 20), principal_brl=4500.0))
    db.commit()
    assert tasks(db, "darf") == []


def test_fixed_income_maturity(db):
    buy = ("buy", TODAY - timedelta(days=200), 1000, 1.0)
    for name, days in (("CDB-VENCIDO", -3), ("CDB-PERTO", 12), ("CDB-LONGE", 90)):
        maturity = (TODAY + timedelta(days=days)).isoformat()
        add(db, name, buy, cls="renda_fixa", rf_indexer="CDI", rf_rate=100.0, rf_maturity_date=maturity)
    out = build_home(db)
    assert [t.title for t in out.tasks if t.kind == "vencimento"] == ["CDB-VENCIDO venceu"]
    assert [e.title for e in out.events if e.kind == "vencimento"] == ["Vencimento de CDB-PERTO"]


def test_reviews_are_tasks_when_due_and_events_before(db):
    for ticker, days, outcome in (("AAAA3", -1, "em_andamento"), ("BBBB3", 10, "em_andamento"), ("CCCC3", 10, "acerto")):
        db.add(InvestmentDecisionLog(
            ticker=ticker, action="compra", decision_date=TODAY - timedelta(days=90), conviction=3, thesis_rationale="t",
            premortem_risks="r", review_date=TODAY + timedelta(days=days), postmortem_outcome=outcome,
        ))
    db.commit()
    out = build_home(db)
    assert [t.ticker for t in out.tasks if t.kind == "revisao"] == ["AAAA3"]
    assert [e.ticker for e in out.events if e.kind == "revisao"] == ["BBBB3"]


def test_missing_event_alert_and_bonus_without_cost(db):
    start = TODAY - timedelta(days=300)
    add(db, "AAAA3", ("buy", start, 100, 10.0))
    db.add(SplitEvent(symbol="AAAA3.SA", event_date=TODAY - timedelta(days=100), factor=2.0))
    add(db, "BBBB3", ("buy", start, 100, 10.0), ("bonus", TODAY - timedelta(days=50), 10, 0.0))
    db.add(AlertRule(ticker="BBBB3", rule_type="price_below", threshold=12.0, label="Comprar BBBB3", is_active=True))
    db.commit()
    out = build_home(db)
    assert {(t.kind, t.ticker, t.severity) for t in out.tasks} == {
        ("evento", "AAAA3", "atencao"), ("alerta", "BBBB3", "info"), ("custo", "BBBB3", "info"),
    }
    assert out.tasks[0].kind == "evento"  # the most important first


def test_calendar_only_has_the_next_30_days(db):
    for months in range(1, 13):
        add(db, f"FII{months:02d}11", ("buy", TODAY - timedelta(days=400), 100, 10.0),
            ("dividend", TODAY - timedelta(days=30 * months), 100, 1.0), cls="fiis")
    events = build_home(db).events
    assert all(TODAY <= e.date <= TODAY + timedelta(days=30) for e in events)
    assert [e.date for e in events] == sorted(e.date for e in events)
    assert all(e.estimated for e in events if e.kind == "provento")


def test_endpoint(db):
    add(db, "AAAA3", ("buy", TODAY, 10, 10.0), updated=timedelta(days=9))
    app.dependency_overrides[get_db] = lambda: db
    try:
        body = TestClient(app).get("/api/portfolio/home").json()
    finally:
        app.dependency_overrides.clear()
    assert body["calendar_days"] == 30 and body["tasks"][0]["kind"] == "cotacao"
