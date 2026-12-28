from datetime import date, datetime, timezone
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Asset, NewsArticle, Transaction
from app.schemas import RebalanceRequest
from app.services.fixed_income import calculate_fixed_income_position, count_business_days
from app.services.portfolio import build_portfolio_summary
from app.services.rebalancer import simulate_rebalance
from app.services.seed import seed_sample_portfolio


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    session = Session()
    try:
        yield session
    finally:
        session.close()


def test_fixed_income_curve_accrual(db_session):
    asset = Asset(
        ticker="CDB-TEST",
        name="CDB 100% CDI",
        asset_class="renda_fixa",
        currency="BRL",
        rf_indexer="CDI",
        rf_rate=100.0,
    )
    db_session.add(asset)
    db_session.flush()

    tx = Transaction(
        asset_id=asset.id,
        tx_type="buy",
        trade_date=date(2025, 1, 2),
        quantity=1000.0,
        unit_price=1.0,
        fees=0.0,
        fx_rate=1.0,
    )
    db_session.add(tx)
    db_session.commit()

    bdays = count_business_days(date(2025, 1, 2), date(2026, 1, 2))
    assert bdays >= 250

    qty, cost, current = calculate_fixed_income_position(
        asset, [tx], cdi_annual=12.0, ipca_annual=4.5, as_of=date(2026, 1, 2)
    )
    assert qty == pytest.approx(1000.0)
    assert cost == pytest.approx(1000.0)
    # Slightly more than 12% because there are ~261 weekdays in a year
    assert 1118.0 < current < 1135.0


def test_seed_portfolio_and_summary(db_session):
    inserted = seed_sample_portfolio(db_session, force=True)
    assert inserted is True

    summary = build_portfolio_summary(db_session)
    assert summary.asset_count == 10
    assert summary.total_value_brl > 0
    assert summary.total_cost_brl > 0
    assert summary.total_dividends_brl > 0
    assert abs(sum(c.current_weight_pct for c in summary.by_class) - 100.0) < 0.2
    assert abs(sum(c.target_pct for c in summary.by_class) - 100.0) < 0.01
    assert summary.usd_exposure_pct > 0


def test_rebalance_allocates_full_contribution_respecting_limits(db_session):
    seed_sample_portfolio(db_session, force=True)
    summary = build_portfolio_summary(db_session)

    req = RebalanceRequest(
        contribution_brl=2500.0,
        max_assets=3,
        min_order_brl=100.0,
        only_underweight=True,
    )
    res = simulate_rebalance(summary, req)

    assert len(res.suggestions) <= 3
    assert res.allocated_brl == pytest.approx(2500.0, abs=0.05)
    assert res.unallocated_brl == pytest.approx(0.0, abs=0.05)
    assert all(s.suggested_amount_brl >= 100.0 for s in res.suggestions)
    assert res.projected_total_brl == pytest.approx(summary.total_value_brl + 2500.0, abs=0.05)


def test_api_endpoints_end_to_end():
    from fastapi.testclient import TestClient
    from app.database import get_db
    from app.main import app

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    connection = engine.connect()
    Base.metadata.create_all(bind=connection)
    TestingSession = sessionmaker(bind=connection)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        db = TestingSession()
        seed_sample_portfolio(db, force=True)
        db.close()

        client = TestClient(app)

        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        summary_res = client.get("/api/portfolio/summary")
        assert summary_res.status_code == 200
        summary_data = summary_res.json()
        assert summary_data["asset_count"] == 10
        assert len(summary_data["by_class"]) == 5

        rebalance_res = client.post(
            "/api/portfolio/rebalance",
            json={"contribution_brl": 3000.0, "max_assets": 3, "min_order_brl": 100.0, "only_underweight": True},
        )
        assert rebalance_res.status_code == 200
        assert rebalance_res.json()["allocated_brl"] == pytest.approx(3000.0, abs=0.05)

        asset_res = client.post(
            "/api/assets",
            json={
                "ticker": "BBAS3",
                "name": "Banco do Brasil ON",
                "asset_class": "acoes_br",
                "currency": "BRL",
                "sector": "Financeiro",
                "target_score": 8.0,
                "last_price": 28.5,
            },
        )
        assert asset_res.status_code == 201
        asset_id = asset_res.json()["id"]

        tx_res = client.post(
            "/api/transactions",
            json={
                "asset_id": asset_id,
                "tx_type": "buy",
                "trade_date": "2026-06-01",
                "quantity": 100,
                "unit_price": 27.0,
                "fees": 0.0,
                "fx_rate": 1.0,
                "notes": "Teste compra",
            },
        )
        assert tx_res.status_code == 201
        assert tx_res.json()["total_brl"] == pytest.approx(2700.0)

        # Phase 2 endpoints: Performance & Dividends
        perf_res = client.get("/api/portfolio/performance?period=all")
        assert perf_res.status_code == 200
        perf_data = perf_res.json()
        assert len(perf_data["series"]) > 30
        assert len(perf_data["monthly_returns"]) >= 6
        assert perf_data["metrics"]["cdi_return_pct"] > 0
        assert perf_data["metrics"]["ipca_return_pct"] > 0

        perf_6m = client.get("/api/portfolio/performance?period=6m")
        assert perf_6m.status_code == 200
        assert perf_6m.json()["metrics"]["period"] == "6m"

        div_res = client.get("/api/portfolio/dividends")
        assert div_res.status_code == 200
        div_data = div_res.json()
        assert div_data["total_received_brl"] > 500
        assert div_data["payment_count"] >= 20
        assert div_data["portfolio_yoc_pct"] > 0
        assert len(div_data["by_month"]) >= 10
        assert len(div_data["by_asset"]) >= 5

        # Phase 3 endpoint: Risk & Diversification
        risk_res = client.get("/api/portfolio/risk?period=all")
        assert risk_res.status_code == 200
        risk_data = risk_res.json()
        assert risk_data["metrics"]["annualized_vol_pct"] >= 0
        assert risk_data["metrics"]["max_drawdown_pct"] <= 0
        assert risk_data["metrics"]["effective_asset_count"] > 4
        assert len(risk_data["drawdown_series"]) > 30
        assert len(risk_data["correlation"]["tickers"]) >= 5
        assert len(risk_data["by_risk_factor"]) >= 4
        assert len(risk_data["by_sector"]) >= 5
        assert len(risk_data["alerts"]) >= 2

        # Phase 4 endpoints: Screener, Checklists, and Monte Carlo Simulator
        scr_res = client.get("/api/study/screener")
        assert scr_res.status_code == 200
        scr_data = scr_res.json()
        assert len(scr_data) >= 18
        assert any(item["in_portfolio"] for item in scr_data)
        itub = next(item for item in scr_data if item["ticker"] == "ITUB4")
        assert itub["graham_fair_price"] is not None and itub["graham_fair_price"] > 0
        assert itub["bazin_fair_price"] is not None and itub["bazin_fair_price"] > 0
        assert itub["earnings_yield_pct"] is not None and itub["earnings_yield_pct"] > 5
        assert sum(itub["pillars"].values()) == itub["quality_score"]

        val_res = client.post(
            "/api/study/valuation",
            json={
                "ticker": "ITUB4",
                "current_price": 36.9,
                "lpa": 4.24,
                "vpa": 19.95,
                "dpa": 2.73,
                "graham_multiplier": 22.5,
                "bazin_target_yield_pct": 6.0,
                "discount_rate_pct": 12.5,
                "growth_5y_pct": 10.0,
                "terminal_growth_pct": 4.5,
                "projection_years": 5,
            },
        )
        assert val_res.status_code == 200
        val_data = val_res.json()
        assert val_data["consensus_fair_price"] > 36.9
        assert val_data["verdict"] == "subavaliado"
        assert len(val_data["models"]) == 4

        ck_list = client.get("/api/study/checklists")
        assert ck_list.status_code == 200
        first_asset_id = ck_list.json()[0]["asset_id"]

        ck_put = client.put(
            f"/api/study/checklists/{first_asset_id}",
            json={
                "moat_ok": True,
                "debt_ok": True,
                "valuation_ok": True,
                "governance_ok": True,
                "fit_ok": True,
                "fair_price": 60.0,
                "thesis_notes": "Tese validada",
                "risks_notes": "Monitorar margens",
            },
        )
        assert ck_put.status_code == 200
        assert ck_put.json()["checklist_score"] == 5
        assert ck_put.json()["fair_price"] == pytest.approx(60.0)

        sim_res = client.post(
            "/api/portfolio/simulate",
            json={
                "initial_patrimony_brl": 50000.0,
                "monthly_contribution_brl": 2500.0,
                "annual_contribution_growth_pct": 5.0,
                "years": 15,
                "expected_annual_return_pct": 12.5,
                "annual_inflation_pct": 4.65,
                "annual_volatility_pct": 11.0,
                "target_monthly_income_brl": 8000.0,
                "safe_withdrawal_rate_pct": 4.5,
                "simulations": 300,
            },
        )
        assert sim_res.status_code == 200
        sim_data = sim_res.json()
        assert len(sim_data["points"]) == 16
        assert sim_data["summary"]["final_p90_real_brl"] > sim_data["summary"]["final_p50_real_brl"]
        assert sim_data["summary"]["final_p50_real_brl"] > sim_data["summary"]["final_p10_real_brl"]
        assert 0.0 <= sim_data["summary"]["success_probability_pct"] <= 100.0

        # Market News Hub endpoints
        assert client.get("/api/news").json()["total_count"] == 0  # nothing is invented before the first download
        with TestingSession() as news_db:
            for n, (title, live) in enumerate([("WEG tem lucro recorde", True), ("Juros caem", True), ("Texto de exemplo sobre WEG", False)]):
                news_db.add(NewsArticle(url_hash=str(n), title=title, url="https://example.com/n", source="Teste", category="acoes_br", sentiment="neutral",
                                        related_tickers="WEGE3" if n == 0 else "", published_at=datetime.now(timezone.utc), is_bookmarked=False, is_live=live))
            news_db.commit()
        news_res = client.get("/api/news")
        assert news_res.status_code == 200
        news_data = news_res.json()
        assert news_data["total_count"] == 2
        assert news_data["portfolio_related_count"] == 1
        first_news_id = news_data["articles"][0]["id"]

        bm_res = client.patch(f"/api/news/{first_news_id}/bookmark")
        assert bm_res.status_code == 200
        assert bm_res.json()["is_bookmarked"] is True

        bm_only = client.get("/api/news?only_bookmarked=true")
        assert bm_only.status_code == 200
        assert len(bm_only.json()["articles"]) == 1

        # OpenBB v5 Bridge endpoints (works in SDK, REST API, or fallback mode)
        obb_status = client.get("/api/openbb/status")
        assert obb_status.status_code == 200
        assert obb_status.json()["mode"] in ("sdk", "rest_api", "fallback")
        assert obb_status.json()["api_version"] == "v5"

        obb_quote = client.get("/api/openbb/quote?symbol=ITUB4.SA&provider=nasdaq")
        assert obb_quote.status_code == 200
        assert obb_quote.json()["symbol"] == "ITUB4.SA"

        obb_fund = client.get("/api/openbb/fundamentals?symbol=ITUB4.SA&provider=nasdaq")
        assert obb_fund.status_code == 200
        assert obb_fund.json()["pe_ratio"] is not None

        term_res = client.get("/api/openbb/terminal/WEGE3.SA?days=180")
        assert term_res.status_code == 200
        term_data = term_res.json()
        assert len(term_data["history"]["points"]) >= 30
        assert len(term_data["technicals"]) == len(term_data["history"]["points"])
        rsi_vals = [t["rsi14"] for t in term_data["technicals"] if t["rsi14"] is not None]
        assert len(rsi_vals) > 0 and all(0.0 <= v <= 100.0 for v in rsi_vals)
        assert term_data["portfolio_overlay"]["in_portfolio"] is True
        assert term_data["portfolio_overlay"]["avg_price_native"] > 0
        assert len(term_data["portfolio_overlay"]["markers"]) >= 2

        comp_res = client.get("/api/openbb/compare?symbols=WEGE3.SA,^BVSP&days=180")
        assert comp_res.status_code == 200
        assert len(comp_res.json()["series"]) == 2

        macro_res = client.get("/api/openbb/macro")
        assert macro_res.status_code == 200
        assert len(macro_res.json()["items"]) == 3  # offline: only the stored indicators

        # Full Bloomberg Terminal OpenBB modules (FA, DES/ANR/DVD, RV, YCRV, MOST)
        fa_res = client.get("/api/openbb/financials/ITUB4.SA")
        assert fa_res.status_code == 200
        assert fa_res.json()["rows"] == []

        des_res = client.get("/api/openbb/description/ITUB4.SA")
        assert des_res.status_code == 200
        des = des_res.json()
        assert (des["consensus"], des["dividends"], des["beta"], des["market_cap_label"]) == (None, [], None, "N/D")

        rv_res = client.get("/api/openbb/peers/ITUB4.SA")
        assert rv_res.status_code == 200
        rv_data = rv_res.json()
        assert rv_data["sector"] == "Bancos Brasil"
        assert len(rv_data["peers"]) == 5
        assert "BBDC4" in [p["ticker"] for p in rv_data["peers"]]

        # Strict institutional peer checks:
        # 1) Embraer (EMBJ3, plus legacy alias EMBR3) -> Global Aviation & Aerospace
        rv_emb = client.get("/api/openbb/peers/EMBR3.SA")
        assert rv_emb.status_code == 200
        emb_peers = [p["ticker"] for p in rv_emb.json()["peers"]]
        assert rv_emb.json()["sector"] == "Aviação & Aeroespacial (Fabricantes)"
        assert "EMBJ3" in emb_peers and "BA" in emb_peers and "AIR.PA" in emb_peers

        # 2) WEG -> Global Electrical Equipment & Automation (not auto parts/banks)
        rv_weg = client.get("/api/openbb/peers/WEGE3.SA")
        assert rv_weg.status_code == 200
        weg_peers = [p["ticker"] for p in rv_weg.json()["peers"]]
        assert rv_weg.json()["sector"] == "Equipamentos Elétricos & Automação"
        assert "ETN" in weg_peers and "SIE.DE" in weg_peers and "ITUB4" not in weg_peers

        # 3) Transmission (TAEE11 / ISAE4 ex-TRPL4) separated from Generation
        rv_tr = client.get("/api/openbb/peers/TRPL4.SA")
        assert rv_tr.status_code == 200
        tr_peers = [p["ticker"] for p in rv_tr.json()["peers"]]
        assert rv_tr.json()["sector"] == "Transmissão de Energia (BR)"
        assert "ISAE4" in tr_peers and "TAEE11" in tr_peers

        # 4) Logistics FIIs separated from CRI Paper FIIs
        rv_fii = client.get("/api/openbb/peers/HGLG11.SA")
        assert rv_fii.status_code == 200
        fii_peers = [p["ticker"] for p in rv_fii.json()["peers"]]
        assert rv_fii.json()["sector"] == "FIIs Logística"
        assert "XPLG11" in fii_peers and "KNCR11" not in fii_peers

        # 5) Semiconductors separated from Big Tech
        rv_nvda = client.get("/api/openbb/peers/NVDA")
        assert rv_nvda.status_code == 200
        nvda_peers = [p["ticker"] for p in rv_nvda.json()["peers"]]
        assert rv_nvda.json()["sector"] == "Semicondutores & IA"
        assert "AVGO" in nvda_peers and "AMD" in nvda_peers and "TSM" in nvda_peers

        ycrv_res = client.get("/api/openbb/yield-curve")
        assert ycrv_res.status_code == 200
        assert len(ycrv_res.json()["curve"]) == 7

        most_res = client.get("/api/openbb/movers")
        assert most_res.status_code == 200
        assert most_res.json()["data_origin"] == "unavailable"
    finally:
        app.dependency_overrides.clear()
        connection.close()

