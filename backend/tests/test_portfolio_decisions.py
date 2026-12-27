"""Rebalancing, income projection, attribution, screener repricing and portfolio optimization."""

from datetime import date, timedelta
import itertools
import math
import random

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Asset, SplitEvent, Transaction
from app.schemas import FinancialYearRow, RebalanceRequest
from app.services.dividends import build_dividends_summary
from app.services.fundamental_pro import build_fundamental_pro_diagnostics
from app.services.performance import build_portfolio_performance
from app.services.portfolio import build_portfolio_summary
from app.services.quant_lab import _bond_annual_return, _optimize_max_sharpe, _portfolio_stats, build_quant_lab
from app.services.rebalancer import simulate_rebalance
from app.services.screener import SCREENER_UNIVERSE, list_screener_items

TODAY = date.today()


def ago(days):
    return TODAY - timedelta(days=days)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, cls, price, *txs, currency="BRL", **extra):
    asset = Asset(ticker=ticker, name=ticker, asset_class=cls, currency=currency, last_price=price, **extra)
    db.add(asset)
    db.flush()
    for kind, day, qty, unit, *rest in txs:
        db.add(Transaction(
            asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=unit,
            fees=rest[0] if rest else 0.0, fx_rate=rest[1] if len(rest) > 1 else 1.0,
        ))
    db.commit()
    return asset


def holding(db, ticker):
    return next(h for h in build_portfolio_summary(db).holdings if h.ticker == ticker)


# --- Closed positions ----------------------------------------------------------------------------------------


def test_closed_asset_not_suggested(db):
    add(db, "WEGE3", "acoes_br", 50.0, ("buy", ago(300), 100, 40.0))
    sold = add(db, "ITUB4", "acoes_br", 30.0, ("buy", ago(300), 100, 30.0), ("sell", ago(100), 100, 35.0))
    add(db, "BBAS3", "acoes_br", 25.0)  # never bought: still a candidate
    closed = holding(db, "ITUB4")
    assert closed.is_closed is True and closed.target_weight_pct == 0.0
    assert holding(db, "WEGE3").target_weight_pct == holding(db, "BBAS3").target_weight_pct == 15.0  # 30% split by two
    plan = simulate_rebalance(build_portfolio_summary(db), RebalanceRequest(contribution_brl=5000))
    assert "BBAS3" in {s.ticker for s in plan.suggestions} and "ITUB4" not in {s.ticker for s in plan.suggestions}

    db.add(Transaction(asset_id=sold.id, tx_type="buy", trade_date=ago(1), quantity=10, unit_price=30.0))
    db.commit()
    db.expire_all()
    assert holding(db, "ITUB4").is_closed is False and holding(db, "ITUB4").target_weight_pct > 0


def test_partial_redemption_does_not_close_a_bond(db):
    bond = add(
        db, "CDB-1", "renda_fixa", 1.0, ("buy", ago(2000), 1000, 1.0), ("sell", ago(5), 1000, 1.0),
        rf_indexer="CDI", rf_rate=100.0,
    )
    left = holding(db, "CDB-1")
    assert left.current_value_brl > 100 and left.is_closed is False
    db.add(Transaction(asset_id=bond.id, tx_type="sell", trade_date=TODAY, quantity=left.current_value_brl, unit_price=1.0))
    db.commit()
    db.expire_all()
    assert holding(db, "CDB-1").is_closed is True


# --- Whole units ---------------------------------------------------------------------------------------------


def plan(db, amount, **options):
    return simulate_rebalance(build_portfolio_summary(db), RebalanceRequest(contribution_brl=amount, **options))


def test_b3_whole_units(db):
    add(db, "HGLG11", "fiis", 157.0)
    add(db, "EGIE3", "acoes_br", 31.0)
    add(db, "WEGE3", "acoes_br", 52.4)
    result = plan(db, 1000, min_order_brl=0)
    for s in result.suggestions:
        assert s.estimated_units == int(s.estimated_units) > 0
        assert s.suggested_amount_brl == pytest.approx(s.estimated_units * s.unit_price_brl)
    assert result.allocated_brl + result.unallocated_brl == pytest.approx(1000)
    assert result.unallocated_brl < 31.0  # not even the cheapest share fits


def test_fractional_assets_absorb_the_rest(db):
    add(db, "WEGE3", "acoes_br", 52.4)
    add(db, "TESOURO", "renda_fixa", 1.0, rf_indexer="CDI", rf_rate=100.0)
    result = plan(db, 1000, min_order_brl=0)
    assert result.unallocated_brl == 0.0 and result.allocated_brl == pytest.approx(1000)


def test_unaffordable_share_leaves_room_for_another(db):
    add(db, "CARO3", "acoes_br", 900.0, target_score=10)
    add(db, "BARA3", "acoes_br", 10.0, target_score=1)
    result = plan(db, 500, max_assets=1, min_order_brl=0)
    assert [(s.ticker, s.estimated_units) for s in result.suggestions] == [("BARA3", 50)]
    assert plan(db, 5, min_order_brl=0).suggestions == []


def test_orders_reach_the_minimum_after_rounding(db):
    add(db, "AAAA3", "acoes_br", 60.0)
    add(db, "BBBB3", "acoes_br", 70.0)
    result = plan(db, 230, min_order_brl=100)
    assert all(s.suggested_amount_brl >= 100 for s in result.suggestions) and result.suggestions


# --- Income projection ---------------------------------------------------------------------------------------


def test_projection_follows_the_current_position(db):
    add(
        db, "BBAS3", "acoes_br", 30.0, ("buy", ago(400), 1000, 30.0),
        ("dividend", ago(200), 1000, 1.0), ("dividend", ago(100), 1000, 1.0), ("sell", ago(20), 900, 30.0),
    )
    report = build_dividends_summary(db)
    assert report.projected_12m_brl == pytest.approx(200.0)
    assert report.last_12m_brl == 2000.0  # what was really received does not change
    assert report.by_asset[0].current_yield_pct == pytest.approx(200 / 3000 * 100, abs=0.01)


def test_projection_adjusts_for_splits_and_total_amount_entries(db):
    add(
        db, "WEGE3", "acoes_br", 25.0, ("buy", ago(400), 100, 50.0),
        ("dividend", ago(200), 1, 100.0),  # typed as a single total: R$ 1 per share
        ("split", ago(100), 2, 0.0),
    )
    assert build_dividends_summary(db).projected_12m_brl == pytest.approx(100.0)


def test_new_fii_is_annualized_by_the_months_observed(db):
    add(db, "HGLG11", "fiis", 100.0, ("buy", ago(70), 100, 100.0), ("dividend", ago(45), 100, 1.0), ("dividend", ago(15), 100, 1.0))
    months = len({ago(45).month, ago(15).month})
    assert build_dividends_summary(db).projected_12m_brl == pytest.approx(200.0 * 12 / months)


def test_old_fii_keeps_the_observed_year(db):
    paid = [("dividend", ago(15 + 30 * i), 100, 1.0) for i in range(12)]
    add(db, "HGLG11", "fiis", 100.0, ("buy", ago(800), 100, 100.0), *paid)
    assert build_dividends_summary(db).projected_12m_brl == pytest.approx(1200.0)


# --- Attribution ---------------------------------------------------------------------------------------------


def test_attribution_includes_realized_result(db):
    add(
        db, "V", "internacional", 120.0, ("buy", ago(700), 10, 100.0, 5.0, 5.0), ("sell", ago(300), 5, 150.0, 0.0, 6.0),
        ("dividend", ago(200), 5, 1.0, 0.0, 6.0), currency="USD",
    )
    report = build_portfolio_performance(db).attribution
    assert report.total_realized_brl == pytest.approx(5 * 150 * 6 - 1005 * 5 / 2)  # 1987.50
    value = holding(db, "V").current_value_brl
    assert report.total_pnl_brl == pytest.approx(value + 5 * 150 * 6 + 5 * 6 - 1005 * 5, abs=0.02)  # money out minus money in
    assert report.by_class[0].realized_brl == report.total_realized_brl


def test_attribution_of_a_fully_sold_asset(db):
    add(db, "WEGE3", "acoes_br", 50.0, ("buy", ago(300), 100, 40.0), ("sell", ago(100), 100, 50.0, 10.0))
    report = build_portfolio_performance(db).attribution
    assert (report.total_realized_brl, report.total_pnl_brl) == (990.0, 990.0)
    assert report.top_contributors[0].contribution_pct == 24.75  # over the R$ 4,000 invested


# --- Screener ------------------------------------------------------------------------------------------------


def test_screener_reprices_multiples(db):
    base = next(r for r in SCREENER_UNIVERSE if r["ticker"] == "ITUB4")
    before = next(i for i in list_screener_items(db) if i.ticker == "ITUB4")
    assert before.price_from_catalog is True and before.pe_ratio == base["pe_ratio"]
    add(db, "ITUB4", "acoes_br", base["price"] * 2)
    after = next(i for i in list_screener_items(db) if i.ticker == "ITUB4")
    assert after.price_from_catalog is False
    assert after.pe_ratio == pytest.approx(base["pe_ratio"] * 2) and after.pb_ratio == pytest.approx(base["pb_ratio"] * 2)
    assert after.dividend_yield_pct == pytest.approx(base["dividend_yield_pct"] / 2)
    assert after.earnings_yield_pct == pytest.approx(before.earnings_yield_pct / 2, abs=0.02)
    assert after.quality_score < before.quality_score


def test_screener_considers_bonus_shares_issued_after_the_catalog(db):
    base = next(r for r in SCREENER_UNIVERSE if r["ticker"] == "EGIE3")
    add(db, "EGIE3", "acoes_br", base["price"] / 1.4)
    db.add(SplitEvent(symbol="EGIE3.SA", event_date=date(2025, 11, 27), factor=1.4))
    db.add(SplitEvent(symbol="EGIE3.SA", event_date=date(2018, 12, 5), factor=1.25))  # already in the catalog figures
    db.commit()
    item = next(i for i in list_screener_items(db) if i.ticker == "EGIE3")
    assert (item.pe_ratio, item.dividend_yield_pct) == (pytest.approx(base["pe_ratio"]), pytest.approx(base["dividend_yield_pct"]))
    assert item.lpa == pytest.approx(base["lpa"] / 1.4, abs=1e-3)
    assert item.graham_fair_price == pytest.approx((22.5 * base["lpa"] * base["vpa"]) ** 0.5 / 1.4, abs=0.02)


# --- Optimization --------------------------------------------------------------------------------------------


def best_by_enumeration(mu, cov, rf):
    """Exact optimum: solve the unconstrained tangency on every subset and keep the best feasible one."""
    from app.services.quant_lab import _solve_linear_system

    n, best = len(mu), -math.inf
    for size in range(1, n + 1):
        for idx in itertools.combinations(range(n), size):
            y = _solve_linear_system([[cov[i][j] for j in idx] for i in idx], [mu[i] - rf for i in idx])
            if y and min(y) >= 0 and sum(y) > 0:
                w = [0.0] * n
                for i, v in zip(idx, y):
                    w[i] = v / sum(y)
                best = max(best, _portfolio_stats(w, mu, cov, rf)[2])
    return best


@pytest.mark.parametrize("seed", range(8))
def test_max_sharpe_near_optimal(seed):
    rng = random.Random(seed)
    n = 7
    factors = [[rng.gauss(0, 0.15) for _ in range(3)] for _ in range(n)]
    cov = [[sum(a * b for a, b in zip(factors[i], factors[j])) + (0.02 if i == j else 0) for j in range(n)] for i in range(n)]
    mu = [rng.uniform(-0.1, 0.4) for _ in range(n)]
    weights = _optimize_max_sharpe(mu, cov, 0.12)
    assert sum(weights) == pytest.approx(1.0) and min(weights) >= 0
    assert _portfolio_stats(weights, mu, cov, 0.12)[2] == pytest.approx(best_by_enumeration(mu, cov, 0.12), rel=1e-4)


def test_max_sharpe_when_nothing_beats_the_risk_free_rate():
    assert _optimize_max_sharpe([0.05, 0.08], [[0.04, 0.0], [0.0, 0.04]], 0.12) == [0.0, 1.0]


@pytest.mark.parametrize("indexer, rate, expected", [
    ("IPCA", 6.5, 1.0465 * 1.065 - 1), ("PRE", 12.0, 0.12), ("CDI", 100.0, 0.1215), ("CDI", None, 0.1215), ("IPCA", None, 0.0465),
])
def test_ipca_bond_return(indexer, rate, expected):
    asset = Asset(ticker="X", name="X", asset_class="renda_fixa", rf_indexer=indexer, rf_rate=rate)
    assert _bond_annual_return(asset, 0.1215, 0.0465) == pytest.approx(expected)


def test_percentage_of_cdi_is_applied():
    asset = Asset(ticker="X", name="X", asset_class="renda_fixa", rf_indexer="CDI", rf_rate=110.0)
    assert 0.1215 * 1.09 < _bond_annual_return(asset, 0.1215, 0.0465) < 0.1215 * 1.12


def test_frontier_deterministic(db):
    # Reference values: the series must not depend on Python's per-process hash seed
    add(db, "PRE-1", "renda_fixa", 1.0, ("buy", ago(400), 1000, 1.0), rf_indexer="PRE", rf_rate=14.0)
    add(db, "IPCA-1", "renda_fixa", 1.0, ("buy", ago(400), 1000, 1.0), rf_indexer="IPCA", rf_rate=6.0)
    report = build_quant_lab(db)
    current = next(s for s in report.frontier_strategies if s.key == "current")
    assert current.expected_return_pct == pytest.approx((14.0 + (1.0465 * 1.06 - 1) * 100) / 2, abs=0.1)
    assert build_quant_lab(db).frontier_strategies == report.frontier_strategies


# --- Fundamentals --------------------------------------------------------------------------------------------


def test_wacc_uses_the_current_rate_and_roic_prefers_the_statements():
    rows = [FinancialYearRow(year="2025", revenue=40.8, ebitda=9.0, net_income=6.78, total_assets=42.65, cash_and_equiv=7.28, total_debt=4.59, equity=18.55)]
    report = build_fundamental_pro_diagnostics(rows, sector="Industrial", catalog_roic_pct=99.0, risk_free_pct=13.9)
    assert report.wacc_eva.cost_of_equity_pct == pytest.approx(13.9 + 5.5)
    assert report.wacc_eva.roic_pct == pytest.approx(9.0 * 0.82 * 0.66 / (18.55 + 4.59 - 7.28) * 100, abs=0.01)
    bank = build_fundamental_pro_diagnostics(rows, sector="Bancos", catalog_roic_pct=15.0)
    assert bank.wacc_eva.roic_pct == 15.0  # not computed for banks
