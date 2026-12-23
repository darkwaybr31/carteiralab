from datetime import date
import math
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Asset, Transaction
from app.schemas import SimulationRequest, ValuationRequest
from app.services.performance import _compute_daily_performance_core, build_portfolio_performance
from app.services.risk import build_risk_analysis
from app.services.screener import _compute_pillars_and_valuation, calculate_fundamental_valuation
from app.services.seed import seed_sample_portfolio
from app.services.simulator import run_long_term_simulation


@pytest.fixture()
def seeded_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    seed_sample_portfolio(db, force=True)
    yield db
    db.close()


def test_risk_uses_unstrided_daily_series_for_long_history(seeded_db):
    # Push earliest transaction > 2 years back to trigger stride=2 on chart series (> 320 weekdays)
    weg = seeded_db.query(Asset).filter(Asset.ticker == "WEGE3").first()
    seeded_db.add(
        Transaction(
            asset_id=weg.id,
            tx_type="buy",
            trade_date=date(2024, 1, 5),
            quantity=10.0,
            unit_price=35.0,
            fees=0.0,
            fx_rate=1.0,
        )
    )
    seeded_db.commit()

    perf = build_portfolio_performance(seeded_db, period="all")
    daily_raw, _ = _compute_daily_performance_core(seeded_db, period="all")
    assert len(daily_raw) > 320
    assert len(perf.series) < len(daily_raw)  # visual chart downsampled

    risk = build_risk_analysis(seeded_db, period="all")
    # Compute reference 1-day 5th-percentile VaR directly on daily_raw
    rets = [
        (daily_raw[i]["cota"] / daily_raw[i - 1]["cota"]) - 1.0
        for i in range(1, len(daily_raw))
        if daily_raw[i - 1]["cota"] > 0
    ]
    sorted_rets = sorted(rets)
    expected_var_pct = round(min(0.0, sorted_rets[max(0, int(0.05 * len(sorted_rets)))] * 100.0), 2)
    assert risk.metrics.var_95_daily_pct == pytest.approx(expected_var_pct, abs=0.02)

    # Correlation matrix must have no NaNs and fixed income must have 0.0 vol / 0.0 corr with equities
    for row in risk.correlation.matrix:
        for val in row:
            assert math.isfinite(val)
    rf_items = [a for a in risk.asset_risks if a.asset_class == "renda_fixa"]
    assert all(a.annualized_vol_pct == 0.0 for a in rf_items)


def test_screener_penalizes_negative_multiples():
    distressed = {
        "ticker": "BAD",
        "asset_class": "internacional",
        "sector": "Indústria",
        "pe_ratio": -15.0,
        "pb_ratio": -9.5,
        "ev_ebitda": -5.0,
        "dividend_yield_pct": 0.0,
        "roe_pct": -40.0,
        "roic_pct": -10.0,
        "net_margin_pct": -20.0,
        "debt_ebitda": -4.0,
    }
    pillars, total, _ = _compute_pillars_and_valuation(distressed, 100.0)
    assert pillars.valuation <= 6
    assert pillars.profitability <= 6
    assert pillars.solvency <= 10
    assert total < 35


def test_valuation_fii_bazin_and_dcf_fcf_conversion():
    fii_val = calculate_fundamental_valuation(
        ValuationRequest(
            ticker="HGLG11",
            asset_class="fiis",
            current_price=159.80,
            lpa=0.0,
            vpa=158.20,
            dpa=13.74,
        )
    )
    bazin = next(m for m in fii_val.models if m.model == "bazin")
    assert bazin.fair_price == pytest.approx(13.74 / 0.08, abs=0.02)

    dcf_full = calculate_fundamental_valuation(
        ValuationRequest(current_price=50.0, lpa=5.0, vpa=20.0, dpa=2.0, fcf_conversion_pct=100.0)
    )
    dcf_half = calculate_fundamental_valuation(
        ValuationRequest(current_price=50.0, lpa=5.0, vpa=20.0, dpa=2.0, fcf_conversion_pct=50.0)
    )
    fp_full = next(m.fair_price for m in dcf_full.models if m.model == "dcf")
    fp_half = next(m.fair_price for m in dcf_half.models if m.model == "dcf")
    assert fp_half == pytest.approx(fp_full * 0.5, abs=0.05)


def test_simulator_reports_negative_real_compound_interest():
    sim = run_long_term_simulation(
        SimulationRequest(
            initial_patrimony_brl=100_000.0,
            monthly_contribution_brl=0.0,
            years=10,
            expected_annual_return_pct=2.0,
            annual_inflation_pct=8.0,
            annual_volatility_pct=0.0,
            target_monthly_income_brl=5000.0,
            safe_withdrawal_rate_pct=4.0,
            simulations=100,
        )
    )
    assert sim.summary.final_p50_real_brl < 100_000.0
    assert sim.summary.compound_interest_real_brl < 0.0
