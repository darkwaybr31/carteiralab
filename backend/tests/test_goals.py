"""Savings goals: monthly amount, pace, deadlines and links with assets."""

from datetime import date, timedelta

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import AlertRule, Asset, Goal, GoalAsset, Transaction
from app.schemas import GoalIn
from app.services.goals import GoalError, list_goals, monthly_needed, months_at_pace, months_until, save_goal
from app.services.home import build_home

TODAY = date(2026, 6, 15)
FAR = date.today() + timedelta(days=3650)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    session.add(AlertRule(ticker=None, rule_type="weight_above", threshold=99.0, label="x", is_active=False))
    session.commit()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, price=10.0):
    asset = Asset(ticker=ticker, name=ticker, asset_class="acoes_br", currency="BRL", last_price=price)
    db.add(asset)
    db.flush()
    for kind, day, qty, unit in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=unit))
    db.commit()
    return asset


def goal(db, *assets, name="Casa", target=10_000.0, on=FAR, rate=0.0, outside=0.0):
    payload = GoalIn(name=name, target_brl=target, target_date=on, real_return_pct=rate, outside_brl=outside, asset_ids=[a.id for a in assets])
    return save_goal(db, payload)


@pytest.mark.parametrize("target,months", [
    (date(2026, 6, 15), 0), (date(2026, 7, 14), 0), (date(2026, 7, 15), 1), (date(2027, 6, 15), 12), (date(2020, 1, 1), 0),
])
def test_whole_months_left(target, months):
    assert months_until(TODAY, target) == months


def test_monthly_amount_by_hand():
    assert monthly_needed(0, 12_000, 12, 0.0) == 1000.0
    assert monthly_needed(6_000, 12_000, 12, 0.0) == 500.0
    assert monthly_needed(12_000, 12_000, 12, 0.05) == 0.0
    assert monthly_needed(1_000, 3_000, 0, 0.05) == 2000.0  # no month left: all of it
    assert monthly_needed(11_800, 12_000, 12, 0.05) == 0.0  # the return alone gets there


@pytest.mark.parametrize("saved,rate,months", [(0, 0.04, 60), (5_000, 0.06, 120), (2_000, 0.0, 7)])
def test_monthly_amount_really_reaches_the_target(saved, rate, months):
    monthly = monthly_needed(saved, 50_000, months, rate)
    balance = saved
    for _ in range(months):
        balance = balance * (1 + rate) ** (1 / 12) + monthly
    assert balance == pytest.approx(50_000, abs=0.01)
    assert months_at_pace(saved, 50_000, monthly, rate) == months


def test_pace_that_never_arrives():
    assert months_at_pace(1_000, 2_000, 0, 0.0) is None
    assert months_at_pace(0, 2_000, 0, 0.05) is None
    assert months_at_pace(1_000, 2_000, -50, 0.05) is None  # takes out more than it earns
    assert months_at_pace(1_000, 2_000, 0, 0.05) == 171  # ln 2 / ln 1.05 years
    assert months_at_pace(3_000, 2_000, 0, 0.0) == 0


def test_pace_is_the_new_money_of_the_last_six_months(db):
    asset = add(db, "AAAA3", ("buy", date(2024, 1, 5), 1000, 10), ("buy", date(2026, 2, 10), 300, 10), ("buy", date(2026, 5, 10), 200, 10),
                ("sell", date(2026, 5, 20), 50, 10), ("dividend", date(2026, 5, 25), 100, 3))
    goal(db, asset, target=100_000)
    [out] = list_goals(db, today=TODAY).goals
    assert out.monthly_pace_brl == round((3000 + 2000 - 500 - 300) / 6, 2)


def test_new_goal_is_not_diluted_over_months_that_did_not_exist(db):
    asset = add(db, "AAAA3", ("buy", date(2026, 5, 20), 100, 10), ("buy", date(2026, 6, 10), 100, 10))
    goal(db, asset, target=100_000)
    assert list_goals(db, today=TODAY).goals[0].monthly_pace_brl == 2000.0  # first purchase 26 days ago


def test_status_and_totals(db):
    a = add(db, "AAAA3", ("buy", date(2026, 6, 1), 100, 10))
    b = add(db, "BBBB3", ("buy", date(2024, 6, 1), 100, 10))
    goal(db, a, name="No ritmo", target=5_000, on=date(2030, 6, 15))
    goal(db, b, name="Parada", target=13_000, on=date(2027, 6, 15), outside=0)
    goal(db, name="Fora do app", target=1_000, on=date(2031, 6, 15), outside=1_500)
    out = {g.name: g for g in list_goals(db, today=TODAY).goals}
    assert {n: g.status for n, g in out.items()} == {"No ritmo": "no_ritmo", "Parada": "abaixo", "Fora do app": "alcancada"}
    assert (out["Parada"].saved_brl, out["Parada"].monthly_needed_brl, out["Parada"].expected_on) == (1000.0, 1000.0, None)
    assert (out["Fora do app"].progress_pct, out["Fora do app"].monthly_needed_brl) == (100.0, 0.0)
    assert out["No ritmo"].expected_on == date(2026, 10, 1)  # 4,000 missing, 1,000 a month
    assert list_goals(db, today=TODAY).monthly_needed_brl == pytest.approx(1000 + out["No ritmo"].monthly_needed_brl, abs=0.01)
    assert {g.name: g.status for g in list_goals(db, today=date(2028, 1, 1)).goals}["Parada"] == "vencida"


def test_an_asset_counts_in_one_goal_only(db):
    a, b = add(db, "AAAA3", ("buy", TODAY, 1, 10)), add(db, "BBBB3", ("buy", TODAY, 1, 10))
    first = goal(db, a, name="Casa")
    with pytest.raises(GoalError, match="AAAA3 já está na meta Casa"):
        goal(db, a, b, name="Carro")
    assert db.query(Goal).count() == 1
    payload = GoalIn(name="Casa nova", target_brl=5, target_date=FAR, asset_ids=[a.id, b.id])
    save_goal(db, payload, first)
    assert {link.asset_id for link in db.query(GoalAsset).all()} == {a.id, b.id}
    save_goal(db, payload.model_copy(update={"asset_ids": [b.id]}), first)
    assert [link.asset_id for link in db.query(GoalAsset).all()] == [b.id]


def test_deleting_an_asset_or_a_goal_leaves_nothing_behind(db):
    a, b = add(db, "AAAA3", ("buy", TODAY, 1, 10)), add(db, "BBBB3", ("buy", TODAY, 1, 10))
    saved = goal(db, a, b)
    db.delete(a)
    db.commit()
    db.expire_all()
    assert [x.ticker for x in list_goals(db).goals[0].assets] == ["BBBB3"]
    db.delete(saved)
    db.commit()
    assert db.query(GoalAsset).count() == 0 and db.query(Asset).count() == 1


def test_expired_goal_can_be_edited_without_changing_the_date(db):
    db.add(Goal(name="Antiga", target_brl=100, target_date=date(2020, 1, 1)))
    db.commit()
    old = db.query(Goal).one()
    save_goal(db, GoalIn(name="Renomeada", target_brl=100, target_date=date(2020, 1, 1)), old)
    with pytest.raises(GoalError, match="futura"):
        save_goal(db, GoalIn(name="x", target_brl=100, target_date=date(2021, 1, 1)), old)


def test_home_shows_goals_and_warns(db):
    asset = add(db, "AAAA3", ("buy", date.today() - timedelta(days=900), 100, 10))
    goal(db, asset, name="Casa", target=90_000)
    db.add(Goal(name="Viagem", target_brl=100, target_date=date(2020, 1, 1)))
    db.commit()
    home = build_home(db)
    assert [g.name for g in home.goals] == ["Viagem", "Casa"]
    tasks = {t.title: t for t in home.tasks if t.kind == "meta"}
    assert tasks["O prazo da meta Viagem passou"].severity == "atencao"
    assert tasks["Meta Casa abaixo do ritmo"].severity == "info" and tasks["Meta Casa abaixo do ritmo"].amount_brl > 0


def test_api(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        client = TestClient(app)
        body = {"name": " Casa ", "target_brl": 1000, "target_date": FAR.isoformat()}
        created = client.post("/api/goals", json=body)
        assert created.status_code == 201 and created.json()["goals"][0]["name"] == "Casa"
        goal_id = created.json()["goals"][0]["id"]
        assert client.put(f"/api/goals/{goal_id}", json={**body, "target_brl": 2000}).json()["goals"][0]["target_brl"] == 2000
        for bad in ({"target_brl": 0}, {"name": " "}, {"target_date": "2020-01-01"}, {"asset_ids": [999]}, {"real_return_pct": -1}):
            assert client.post("/api/goals", json={**body, **bad}).status_code == 422, bad
        assert client.put("/api/goals/999", json=body).status_code == 404
        assert client.delete(f"/api/goals/{goal_id}").status_code == 204
        assert client.get("/api/goals").json() == {"goals": [], "monthly_needed_brl": 0}
    finally:
        app.dependency_overrides.clear()
