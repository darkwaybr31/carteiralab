"""The result covers what is held, what was sold and the income, and it is the same number on every screen."""

from datetime import date

import pytest

from app.models import Transaction
from app.services.performance import build_portfolio_performance
from app.services.portfolio import build_portfolio_summary
from tests.test_portfolio_decisions import add, ago, db, holding  # noqa: F401


def test_selling_at_a_loss_keeps_the_loss_in_the_result(db):
    add(db, "ETH", "cripto", 1500.0, ("buy", ago(10), 10, 3000.0, 0.0, 5.0), ("sell", ago(1), 5, 1500.0, 0.0, 6.0),
        ("sell", ago(1), 4, 1500.0, 10.0, 6.0), currency="USD")
    h = holding(db, "ETH")
    sold = 9 * 1500 * 6 - 10 * 6 - 9 * 3000 * 5
    assert h.realized_brl == pytest.approx(sold) and sold == -54060
    assert h.invested_brl == 150000.0
    assert h.result_brl == pytest.approx(h.pnl_brl + sold, abs=0.02)
    assert h.result_pct == pytest.approx(h.result_brl / 150000 * 100, abs=0.01)


def test_sale_at_the_current_price_does_not_change_the_result(db):
    bought = [("buy", ago(300), 100, 40.0), ("dividend", ago(50), 100, 0.5)]
    asset = add(db, "WEGE3", "acoes_br", 25.0, *bought)
    before = build_portfolio_summary(db)
    db.add(Transaction(asset_id=asset.id, tx_type="sell", trade_date=date.today(), quantity=90, unit_price=25.0, fees=0.0, fx_rate=1.0))
    db.commit()
    db.expire_all()
    after = build_portfolio_summary(db)
    assert before.total_result_brl == after.total_result_brl == -1450.0
    assert before.total_result_pct == after.total_result_pct == -36.25
    assert (after.total_pnl_brl, after.total_realized_brl, after.total_dividends_brl) == (-150.0, -1350.0, 50.0)


def test_totals_classes_attribution_and_chart_agree(db):
    add(db, "ITUB4", "acoes_br", 30.0, ("buy", ago(300), 100, 20.0, 5.0), ("sell", ago(200), 100, 35.0, 5.0))  # closed
    add(db, "WEGE3", "acoes_br", 50.0, ("buy", ago(280), 100, 40.0), ("bonus", ago(250), 10, 12.0), ("sell", ago(100), 60, 45.0), ("jcp", ago(80), 50, 1.0))
    add(db, "HGLG11", "fiis", 150.0, ("buy", ago(200), 20, 160.0), ("dividend", ago(30), 20, 1.1))
    s = build_portfolio_summary(db)
    assert s.total_result_brl == pytest.approx(s.total_pnl_brl + s.total_realized_brl + s.total_dividends_brl, abs=0.01)
    assert s.total_result_brl == pytest.approx(sum(h.result_brl for h in s.holdings), abs=0.05)
    assert s.total_result_brl == pytest.approx(sum(c.result_brl for c in s.by_class), abs=0.05)
    assert holding(db, "ITUB4").result_brl == 1490.0
    report = build_portfolio_performance(db)
    assert report.attribution.total_pnl_brl == pytest.approx(s.total_result_brl, abs=0.05)
    assert report.attribution.total_realized_brl == pytest.approx(s.total_realized_brl, abs=0.05)
    last = report.series[-1]
    assert last.portfolio_value_brl == pytest.approx(s.total_value_brl, abs=0.02)
    assert last.profit_brl == pytest.approx(s.total_result_brl, abs=0.05)  # the distance between the two lines


def test_redeemed_bond_keeps_its_gain(db):
    add(db, "CDB", "renda_fixa", None, ("buy", ago(400), 1, 1000.0), ("sell", ago(10), 1, 1130.0), rf_indexer="PRE", rf_rate=12.0)
    s = build_portfolio_summary(db)
    assert s.total_result_brl == pytest.approx(s.total_value_brl + 130.0, abs=0.02)


def test_empty_portfolio_has_no_result(db):
    s = build_portfolio_summary(db)
    assert (s.total_result_brl, s.total_result_pct, s.total_invested_brl) == (0.0, 0.0, 0.0)
