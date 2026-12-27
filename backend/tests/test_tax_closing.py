"""Monthly closing: withheld tax, DARF status, payments and late charges. Expected values computed by hand."""

from datetime import date
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Asset, HistoricalPrice, TaxPayment, TaxWithholding, Transaction
from app.schemas import MonthlyTaxRowOut
from app.services.rate_history import RateHistory
from app.services.seed import seed_sample_portfolio
from app.services.tax_closing import LateCharges, close_months
from app.services.taxes_br import build_tax_report

SELIC = {(2026, 3): 1.21, (2026, 4): 1.09, (2026, 5): 1.07}
CHARGES = LateCharges(SELIC, RateHistory([], [], cdi_annual=12.0, ipca_annual=4.0))
TODAY = date(2026, 6, 10)


def row(month, tax, regime="etf_bdr", sales=30_000.0):
    code = "4600" if regime == "cripto_br" else "6015"
    return MonthlyTaxRowOut(
        month=month, regime=regime, darf_code=code, gross_sales_brl=sales, realized_pnl_brl=0, loss_offset_brl=0,
        taxable_gain_brl=0, tax_rate_pct=15, tax_due_brl=tax, exempt=False, note="",
    )


def withheld(common=0.0, day_trade=0.0):
    return SimpleNamespace(common_brl=common, day_trade_brl=day_trade)


def pay(month, principal, code="6015", paid_on=date(2026, 5, 29), id=1):
    return TaxPayment(id=id, month=month, darf_code=code, paid_on=paid_on, principal_brl=principal, fine_brl=0, interest_brl=0)


def close(rows, withholdings=None, payments=(), gains=None, year=2026, today=TODAY):
    return close_months(rows, gains or {}, withholdings or {}, payments, CHARGES, year, today)


def brief(closing):
    return [(d.month, d.status, d.payable_brl, d.open_brl) for d in closing.darfs]


# --- Status and payments -------------------------------------------------------------------------------------


def test_status_follows_the_calendar_and_the_payment():
    rows = [row(m, 100.0) for m in ("2026-03", "2026-04", "2026-05", "2026-06")]
    closing = close(rows, payments=[pay("2026-03", 100.0)])
    assert [d.status for d in closing.darfs] == ["pago", "vencido", "a_pagar", "em_apuracao"]
    assert closing.darfs[1].due_date == date(2026, 5, 29)
    # The current month is still changing, so it does not count as open
    assert (closing.paid_brl, closing.open_brl, closing.overdue_brl, closing.overdue_count) == (100.0, 200.0, 100.0, 1)


def test_due_day_is_still_on_time():
    assert close([row("2026-04", 100.0)], today=date(2026, 5, 29)).darfs[0].status == "a_pagar"
    assert close([row("2026-04", 100.0)], today=date(2026, 5, 30)).darfs[0].status == "vencido"


def test_partial_payment_and_complement():
    rows = [row("2026-04", 100.0)]
    partial = close(rows, payments=[pay("2026-04", 60.0)]).darfs[0]
    assert (partial.status, partial.paid_brl, partial.open_brl) == ("vencido", 60.0, 40.0)
    assert partial.late_charges.total_brl > 40.0  # charges only on what is missing
    full = close(rows, payments=[pay("2026-04", 60.0), pay("2026-04", 40.0, id=2)]).darfs[0]
    assert (full.status, full.open_brl, len(full.payments), full.late_charges) == ("pago", 0.0, 2, None)


def test_editing_a_trade_after_the_payment_shows_the_difference():
    payments = [pay("2026-04", 100.0)]
    assert close([row("2026-04", 130.0)], payments=payments).darfs[0].open_brl == 30.0
    assert close([row("2026-04", 80.0)], payments=payments).darfs[0].status == "pago_a_maior"
    orphan = close([], payments=payments).darfs[0]  # the sale was deleted
    assert (orphan.status, orphan.tax_brl, orphan.paid_brl) == ("pago_a_maior", 0.0, 100.0)


def test_codes_are_paid_separately():
    rows = [row("2026-04", 100.0), row("2026-04", 50.0, "cripto_br")]
    closing = close(rows, payments=[pay("2026-04", 50.0, code="4600")])
    assert [(d.darf_code, d.status) for d in closing.darfs] == [("6015", "vencido"), ("4600", "pago")]


def test_minimum_amount_is_carried_even_across_years():
    rows = [row("2025-12", 6.0), row("2026-01", 3.0), row("2026-02", 15.0)]
    assert brief(close(rows)) == [("2026-01", "acumulado", 0.0, 0.0), ("2026-02", "vencido", 24.0, 24.0)]


def test_overdue_darfs_of_previous_years_stay_visible():
    closing = close([row("2025-04", 100.0), row("2026-05", 50.0)])
    assert [d.month for d in closing.darfs] == ["2026-05"]
    assert (closing.overdue_count, closing.overdue_brl, closing.open_brl) == (1, 100.0, 150.0)


# --- Withheld tax --------------------------------------------------------------------------------------------


def test_withheld_tax_reduces_the_month_then_the_next_ones():
    rows = [row("2026-03", 20.0), row("2026-04", 100.0)]
    closing = close(rows, {"2026-03": withheld(common=50.0)})
    assert brief(closing) == [("2026-03", "compensado", 0.0, 0.0), ("2026-04", "vencido", 70.0, 70.0)]
    assert (closing.withheld_used_brl, closing.withheld_left_brl) == (50.0, 0.0)


def test_withheld_tax_of_an_exempt_month_is_still_a_credit():
    rows = [row("2026-03", 0.0, "acoes_br"), row("2026-04", 100.0)]
    assert close(rows, {"2026-03": withheld(common=1.5)}).darfs[0].payable_brl == 98.5


def test_day_trade_credit_only_reduces_day_trade_tax():
    rows = [row("2026-04", 100.0), row("2026-04", 40.0, "day_trade")]
    closing = close(rows, {"2026-04": withheld(day_trade=60.0)})
    assert closing.darfs[0].payable_brl == 100.0 and closing.withheld_left_brl == 20.0


def test_balance_of_december_does_not_move_to_january():
    rows = [row("2025-12", 0.0), row("2026-01", 100.0)]
    credit = {"2025-12": withheld(common=30.0)}
    assert close(rows, credit).darfs[0].payable_brl == 100.0
    assert close(rows, credit, year=2025).withheld_left_brl == 30.0  # goes to the annual return


def test_withheld_tax_does_not_reduce_crypto():
    closing = close([row("2026-04", 100.0, "cripto_br")], {"2026-04": withheld(common=30.0)})
    assert closing.darfs[0].payable_brl == 100.0


def test_estimate_is_a_suggestion_and_respects_the_waiver():
    rows = [row("2026-03", 100.0, sales=20_000.0), row("2026-04", 100.0, sales=60_000.0), row("2026-04", 10.0, "day_trade")]
    march, april = close(rows, gains={"2026-04": 250.0}).withheld
    assert (march.estimated_common_brl, april.estimated_common_brl, april.estimated_day_trade_brl) == (0.0, 3.0, 2.5)
    assert march.informed is False and april.used_brl == 0.0  # nothing is deducted without the user


# --- Late charges --------------------------------------------------------------------------------------------


@pytest.mark.parametrize("paid_on, days, fine, interest", [
    (date(2026, 2, 27), 0, 0.0, 0.0),  # on the due date
    (date(2026, 2, 28), 1, 3.3, 0.0),  # still in the month of the due date
    (date(2026, 3, 10), 11, 36.3, 10.0),  # 1% in the month of the payment
    (date(2026, 5, 4), 66, 200.0, 33.0),  # 20% cap; Selic of March and April, plus 1%
])
def test_late_charges(paid_on, days, fine, interest):
    result = CHARGES.compute(1000.0, date(2026, 2, 27), paid_on)
    assert (result.days_late, result.fine_brl, result.interest_brl) == (days, fine, interest)
    assert result.total_brl == pytest.approx(1000 + fine + interest)


def test_missing_selic_month_uses_the_cdi():
    result = CHARGES.compute(1000.0, date(2026, 5, 29), date(2026, 7, 10))  # June has no published Selic
    assert 18.0 < result.interest_brl < 21.0


# --- Report and API ------------------------------------------------------------------------------------------


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    asset = Asset(ticker="BOVA11", name="BOVA11", asset_class="acoes_br", currency="BRL", last_price=100.0)
    session.add(asset)
    session.flush()
    for kind, day, qty, price in (
        ("buy", date(2025, 1, 6), 1000, 100.0), ("sell", date(2025, 4, 10), 500, 120.0),
        ("buy", date(2025, 5, 7), 100, 100.0), ("sell", date(2025, 5, 7), 100, 110.0),  # day trade: +1,000
        ("buy", date(2025, 5, 8), 100, 100.0), ("sell", date(2025, 5, 8), 100, 97.0),  # day trade: -300
    ):
        session.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=price))
    session.commit()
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


def taxes(client, year=2025):
    return client.get(f"/api/portfolio/taxes?year={year}").json()


def test_full_closing_through_the_api(client):
    report = taxes(client)
    assert [(d["month"], d["payable_brl"], d["status"]) for d in report["darf_schedule"]] == [
        ("2025-04", 1500.0, "vencido"), ("2025-05", 140.0, "vencido"),
    ]
    april, may = report["withheld_months"]
    assert april["estimated_common_brl"] == 3.0  # 0.005% of R$ 60,000
    assert may["estimated_day_trade_brl"] == 10.0  # 1% of the winning day only

    assert client.put("/api/taxes/withholding/2025-04", json={"common_brl": 3}).status_code == 204
    assert client.put("/api/taxes/withholding/2025-05", json={"day_trade_brl": 10}).status_code == 204
    payment = {"month": "2025-04", "darf_code": "6015", "paid_on": "2025-05-30", "principal_brl": 1497}
    created = client.post("/api/taxes/payments", json=payment)
    assert created.status_code == 201
    report = taxes(client)
    assert [(d["status"], d["open_brl"]) for d in report["darf_schedule"]] == [("pago", 0.0), ("vencido", 130.0)]
    assert (report["withheld_used_year_brl"], report["darf_paid_year_brl"], report["darf_overdue_brl"]) == (13.0, 1497.0, 130.0)
    assert taxes(client, 2026)["darf_overdue_count"] == 1

    assert client.delete(f"/api/taxes/payments/{created.json()['id']}").status_code == 204
    assert client.delete("/api/taxes/withholding/2025-04").status_code == 204
    assert taxes(client)["darf_schedule"][0]["open_brl"] == 1500.0


@pytest.mark.parametrize("change", [
    {"month": "2025-13"}, {"month": "2099-01"}, {"darf_code": "9999"}, {"principal_brl": 0}, {"principal_brl": -5},
    {"paid_on": "2099-01-01"}, {"paid_on": "2025-03-31"}, {"fine_brl": -1},
])
def test_invalid_payments_are_refused(client, db, change):
    payment = {"month": "2025-04", "darf_code": "6015", "paid_on": "2025-05-30", "principal_brl": 10, **change}
    assert client.post("/api/taxes/payments", json=payment).status_code == 422
    assert db.query(TaxPayment).count() == 0


def test_invalid_withholding_is_refused(client):
    assert client.put("/api/taxes/withholding/2025-00", json={"common_brl": 1}).status_code == 422
    assert client.put("/api/taxes/withholding/2099-01", json={"common_brl": 1}).status_code == 422
    assert client.put("/api/taxes/withholding/2025-04", json={"common_brl": -1}).status_code == 422
    assert client.delete("/api/taxes/payments/999").status_code == 404


def test_late_charges_endpoint_uses_the_official_selic(client, db):
    db.add(HistoricalPrice(symbol="BCB:SELIC", price_date=date(2025, 6, 1), close_price=1.10, source="bcb"))
    db.commit()
    result = client.get("/api/taxes/late-charges/2025-04?paid_on=2025-07-01&principal=1000").json()
    assert result == {"days_late": 32, "fine_brl": 105.6, "interest_brl": 21.0, "total_brl": 1126.6}


def test_sample_portfolio_clears_payments_of_the_previous_one(db):
    db.add_all([pay("2025-04", 10.0), TaxWithholding(month="2025-04", common_brl=1.0, day_trade_brl=0.0)])
    db.commit()
    seed_sample_portfolio(db, force=True)
    assert db.query(TaxPayment).count() == db.query(TaxWithholding).count() == 0
    assert build_tax_report(db, 2026).darf_schedule == []
