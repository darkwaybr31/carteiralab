"""Tests for Wave 4 (remaining): Quant Lab (Stress Test, Markowitz/Risk Parity, Fama-French OLS), OMON, ECO Nowcast & Watchlist."""

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.services.openbb_terminal_extras import _compute_max_pain, fetch_options_monitor, fetch_yield_curve_and_macro
from app.services.quant_lab import _ols_regression, build_quant_lab
from app.services.seed import seed_sample_portfolio


def _make_seeded_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    seed_sample_portfolio(db, force=True)
    return db


def test_quant_lab_stress_tests_efficient_frontier_and_ols_math():
    db = _make_seeded_db()
    ql = build_quant_lab(db)

    assert ql.portfolio_value_brl > 0
    assert len(ql.stress_tests) == 6

    # Verify crisis impact identity: sum(class impacts) == portfolio_impact_brl
    gfc = next(s for s in ql.stress_tests if s.scenario_id == "gfc_2008")
    assert gfc.portfolio_impact_pct < 0
    class_sum = sum(c.impact_brl for c in gfc.by_class)
    assert abs(class_sum - gfc.portfolio_impact_brl) < 0.25

    # Verify Markowitz frontier & strategies
    assert len(ql.frontier_cloud) >= 50
    keys = {s.key for s in ql.frontier_strategies}
    assert keys == {"current", "min_variance", "max_sharpe", "risk_parity"}
    for strat in ql.frontier_strategies:
        assert strat.volatility_pct > 0
        total_w = sum(strat.weights.values())
        assert 95.0 <= total_w <= 105.0

    min_var = next(s for s in ql.frontier_strategies if s.key == "min_variance")
    max_sh = next(s for s in ql.frontier_strategies if s.key == "max_sharpe")
    cur = next(s for s in ql.frontier_strategies if s.key == "current")
    assert min_var.volatility_pct <= cur.volatility_pct + 0.25
    assert max_sh.sharpe_ratio >= cur.sharpe_ratio - 0.05

    # Verify exact pure-Python OLS recovery on synthetic Fama-French series
    x1 = [0.01, -0.02, 0.03, 0.015, -0.01, 0.025, 0.005, -0.03, 0.02, 0.018, -0.005, 0.012]
    x2 = [-0.01, 0.015, 0.005, -0.02, 0.02, -0.005, 0.01, 0.012, -0.015, 0.008, 0.004, -0.01]
    y = [0.002 + 1.1 * a + 0.4 * b for a, b in zip(x1, x2)]
    res = _ols_regression(y, [x1, x2])
    assert res is not None
    betas, r2 = res
    assert abs(betas[0] - 0.002) < 1e-5
    assert abs(betas[1] - 1.1) < 1e-4
    assert abs(betas[2] - 0.4) < 1e-4
    assert r2 > 0.999


def test_omon_max_pain_eco_nowcast_and_watchlist_crud():
    db = _make_seeded_db()

    # Exact Max Pain check: heavy call OI at 100 and put OI at 100 -> optimal max pain == 100.0
    contracts = [
        {"strike": 90.0, "option_type": "call", "open_interest": 100},
        {"strike": 100.0, "option_type": "call", "open_interest": 1000},
        {"strike": 100.0, "option_type": "put", "open_interest": 1000},
        {"strike": 110.0, "option_type": "put", "open_interest": 100},
    ]
    assert _compute_max_pain(contracts) == 100.0

    # B3 ticker must NEVER fabricate synthetic Cboe options chain offline
    omon_br = fetch_options_monitor("WEGE3.SA")
    assert omon_br.data_origin == "unavailable"
    assert omon_br.chain_rows == []

    # YCRV now includes triple curve (BR, US, EU) + 6 ECO Macro Nowcast cards
    ycrv = fetch_yield_curve_and_macro(db)
    assert len(ycrv.curve) == 7
    assert len(ycrv.nowcast_indicators) == 6
    assert {(c.value, c.origin) for c in ycrv.nowcast_indicators} == {("—", "unavailable")}  # offline
    assert {c.key for c in ycrv.nowcast_indicators} == {
        "gdpnow",
        "inflation_nowcast",
        "sofr",
        "gscpi",
        "cmdi",
        "oecd_cli",
    }

    # Test API routes including Watchlist CRUD & Quant Lab
    def _override_db():
        yield db

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)
        r_ql = client.get("/api/portfolio/quant-lab")
        assert r_ql.status_code == 200
        assert len(r_ql.json()["stress_tests"]) == 6

        r_opt = client.get("/api/openbb/options/WEGE3.SA")
        assert r_opt.status_code == 200
        assert r_opt.json()["data_origin"] == "unavailable"

        r_add = client.post("/api/openbb/watchlist", json={"symbol": "NVDA", "label": "NVIDIA Corp."})
        assert r_add.status_code == 201
        item_id = r_add.json()["id"]

        r_list = client.get("/api/openbb/watchlist")
        assert r_list.status_code == 200
        assert any(i["symbol"] == "NVDA" for i in r_list.json())

        r_del = client.delete(f"/api/openbb/watchlist/{item_id}")
        assert r_del.status_code == 204
    finally:
        app.dependency_overrides.pop(get_db, None)
