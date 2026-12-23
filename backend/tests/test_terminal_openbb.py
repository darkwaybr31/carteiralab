from unittest.mock import patch
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.services.market_universe import (
    MARKET_UNIVERSE,
    infer_currency_from_symbol,
    infer_market_asset_class,
)
from app.services.openbb_bridge import (
    _format_symbol_for_v5,
    _normalize_pct,
    fetch_openbb_history,
    fetch_openbb_news,
    fetch_openbb_quote,
    resolve_openbb_provider,
)
from app.services.openbb_terminal_extras import (
    _avg,
    _filter_metric,
    _median,
    fetch_financial_statements,
    fetch_market_movers,
    fetch_security_description,
    fetch_yield_curve_and_macro,
)
from app.services.seed import seed_sample_portfolio


@pytest.fixture()
def api_client():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    conn = engine.connect()
    Base.metadata.create_all(bind=conn)
    Session = sessionmaker(bind=conn)
    db = Session()
    seed_sample_portfolio(db, force=True)
    db.close()

    def override_get_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()
        conn.close()


def test_normalize_pct_explicit_contracts():
    assert _normalize_pct(0.21, from_decimal=True) == 21.0
    assert _normalize_pct(1.60, from_decimal=True) == 160.0
    assert _normalize_pct(0.015, from_decimal=True) == 1.5
    assert _normalize_pct(1.2, from_decimal=False) == 1.2
    assert _normalize_pct(None) is None


def test_fa_accounting_identity_across_entire_market_universe():
    for row in MARKET_UNIVERSE:
        if row["asset_class"] == "cripto":
            continue
        fa = fetch_financial_statements(row["symbol"])
        assert len(fa.rows) == 5, f"{row['symbol']} missing FA rows"
        for yr in fa.rows:
            assert yr.total_debt is not None and yr.cash_and_equiv is not None and yr.net_debt is not None
            assert yr.total_debt >= 0.0
            assert abs(yr.net_debt - round(yr.total_debt - yr.cash_and_equiv, 2)) <= 0.02, (
                f"Accounting mismatch for {row['symbol']} {yr.year}: "
                f"net_debt={yr.net_debt}, total_debt={yr.total_debt}, cash={yr.cash_and_equiv}"
            )
            if yr.operating_cash_flow is not None and yr.capex is not None and yr.free_cash_flow is not None:
                assert abs(yr.free_cash_flow - round(yr.operating_cash_flow - yr.capex, 2)) <= 0.02

    # Boeing (negative VPA & negative net margin) must have positive debt & negative equity
    ba_fa = fetch_financial_statements("BA")
    latest = ba_fa.rows[-1]
    assert latest.total_debt is not None and latest.total_debt > 0
    assert latest.equity is not None and latest.equity < 0
    assert latest.ebitda is not None and latest.ebitda >= latest.net_income


def test_openbb_v5_provider_resolution_and_symbol_formatting():
    # Removed OpenBB v4 providers map cleanly to native v5 providers
    assert resolve_openbb_provider("yfinance") == "nasdaq"
    assert resolve_openbb_provider("fmp") == "nasdaq"
    assert resolve_openbb_provider("polygon") == "cboe"
    assert resolve_openbb_provider("intrinio") == "sec"
    assert resolve_openbb_provider("cboe") == "cboe"
    assert resolve_openbb_provider("sec") == "sec"
    assert resolve_openbb_provider("tmx") == "tmx"
    assert resolve_openbb_provider("federal_reserve", default="federal_reserve") == "federal_reserve"

    assert _format_symbol_for_v5("BBD-B.TO", "tmx") == "BBD.B"
    assert _format_symbol_for_v5("BTC-USD", "nasdaq") == "BTC"
    assert _format_symbol_for_v5("AAPL", "nasdaq") == "AAPL"


def test_fa_v5_sec_and_nasdaq_sdk_mapping_and_zero_preservation():
    class FakeResp:
        def __init__(self, rows):
            self._rows = rows

        def to_dict(self, orient="records"):
            return self._rows

    # 1) OpenBB v5 SEC EDGAR provider-owned namespace (`obb.sec.*`, full USD units)
    class FakeSec:
        def income_statement(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-12-31",
                    "total_revenue": 10e9,
                    "ebitda": 0.0,
                    "net_income": 2e9,
                }
            ])

        def balance_sheet(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-12-31",
                    "total_assets": 20e9,
                    "cash_and_equivalents": 3e9,
                    "short_term_debt": 0.0,
                    "long_term_debt": 0.0,
                    "total_equity": 15e9,
                }
            ])

        def cash_flow(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-12-31",
                    "net_cash_from_operating_activities": 4e9,
                    "purchase_of_plant_property_and_equipment": -1e9,
                    "payment_of_dividends": -0.5e9,
                }
            ])

    # 2) OpenBB v5 Nasdaq provider-owned namespace (`obb.nasdaq.equity.fundamental.*`, $000s scale)
    class FakeNasdaqFundamental:
        def income(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-09-30",
                    "revenue": 391_035_000.0,  # $391.04B in thousands
                    "ebit": 123_216_000.0,
                    "net_income": 93_736_000.0,
                }
            ])

        def balance(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-09-30",
                    "total_assets": 364_980_000.0,
                    "cash_and_cash_equivalents": 29_943_000.0,
                    "short_term_debt": 20_879_000.0,
                    "long_term_debt": 85_750_000.0,
                    "total_shareholders_equity": 56_950_000.0,
                }
            ])

        def cash(self, **kwargs):
            return FakeResp([
                {
                    "period_ending": "2025-09-30",
                    "depreciation_and_amortization": 11_445_000.0,
                    "net_cash_flow_from_operating_activities": 118_254_000.0,
                    "capital_expenditure": -9_447_000.0,
                }
            ])

    class FakeObbV5:
        sec = FakeSec()

        class nasdaq:
            class equity:
                fundamental = FakeNasdaqFundamental()

    with patch("app.services.openbb_terminal_extras.get_openbb_status") as m_st, \
         patch("app.services.openbb_terminal_extras._load_obb_sdk", return_value=(FakeObbV5(), "5.0.0")), \
         patch("app.services.openbb_terminal_extras._cache_get", return_value=None):
        m_st.return_value.mode = "sdk"

        fa_sec = fetch_financial_statements("BBSE3.SA", provider="sec")
        assert fa_sec.mode == "sdk"
        assert fa_sec.provider == "sec"
        assert fa_sec.data_origin == "live"
        r = fa_sec.rows[0]
        assert r.ebitda == 0.0
        assert r.ebitda_margin_pct == 0.0
        assert r.total_debt == 0.0
        assert r.net_debt == -3.0
        assert r.free_cash_flow == 3.0
        assert r.dividends_paid == 0.5

        fa_nsq = fetch_financial_statements("AAPL", provider="nasdaq")
        assert fa_nsq.mode == "sdk"
        assert fa_nsq.provider == "nasdaq"
        r2 = fa_nsq.rows[0]
        assert r2.revenue == pytest.approx(391.04, abs=0.05)
        assert r2.ebitda == pytest.approx(134.66, abs=0.05)
        assert r2.total_debt == pytest.approx(106.63, abs=0.05)
        assert r2.net_debt == pytest.approx(76.69, abs=0.05)
        assert r2.free_cash_flow == pytest.approx(108.81, abs=0.05)


def test_openbb_v5_rest_api_routes_for_quote_history_movers_des_and_ycrv():
    called_paths: list[tuple[str, dict | None]] = []

    def fake_rest(url: str, path: str, params: dict | None = None):
        called_paths.append((path, params))
        if path == "/api/v1/nasdaq/equity/quote":
            return [{"symbol": "AAPL", "name": "Apple Inc.", "last_price": 230.0, "change_percent": 0.015}]
        if path == "/api/v1/cboe/equity/historical":
            return [
                {"date": "2026-01-05", "open": 220.0, "high": 225.0, "low": 219.0, "close": 224.0, "volume": 1000},
                {"date": "2026-01-06", "open": 224.0, "high": 229.0, "low": 223.0, "close": 228.0, "volume": 1200},
                {"date": "2026-01-12", "open": 228.0, "high": 232.0, "low": 227.0, "close": 231.0, "volume": 900},
            ]
        if path == "/api/v1/news/company":
            return [{"title": "Apple launches v5", "url": "https://example.com/aapl", "publisher": "Nasdaq", "date": "2026-01-12"}]
        if path == "/api/v1/nasdaq/equity/profile":
            return [{"name": "Apple Inc.", "sector": "Technology", "stock_exchange": "NASDAQ", "hq_country": "USA"}]
        if path == "/api/v1/nasdaq/equity/estimates/consensus":
            return [{"buy_ratings": 28, "hold_ratings": 8, "sell_ratings": 2, "target_consensus": 260.0, "target_low": 210.0, "target_high": 300.0, "consensus_rating": "Strong Buy"}]
        if path == "/api/v1/nasdaq/equity/fundamental/dividends":
            return [{"ex_dividend_date": "2025-11-10", "amount": 0.25, "dividend_type": "Cash"}]
        if path == "/api/v1/nasdaq/markets/movers":
            cat = (params or {}).get("category")
            if cat == "most_advanced":
                return [{"symbol": "NVDA", "name": "NVIDIA", "price": 140.0, "change_percent": 0.062, "volume": 50e6}]
            if cat == "most_declined":
                return [{"symbol": "BA", "name": "Boeing", "price": 170.0, "change_percent": -0.041, "volume": 12e6}]
            return [{"symbol": "AAPL", "name": "Apple", "price": 230.0, "change_percent": 0.015, "volume": 45e6}]
        if path == "/api/v1/federal_reserve/yield_curve":
            return [
                {"date": "2026-01-12", "maturity": "month_3", "rate": 0.043},
                {"date": "2026-01-12", "maturity": "year_2", "rate": 0.041},
                {"date": "2026-01-12", "maturity": "year_10", "rate": 0.045},
            ]
        if path == "/api/v1/federal_reserve/ny/effr":
            return [{"date": "2026-01-12", "rate": 0.0433, "target_range_lower": 0.0425, "target_range_upper": 0.045}]
        return []

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(bind=engine)()
    try:
        with patch("app.services.openbb_bridge.get_openbb_status") as m_st1, \
             patch("app.services.openbb_terminal_extras.get_openbb_status") as m_st2, \
             patch("app.services.openbb_bridge._fetch_rest_results", side_effect=fake_rest), \
             patch("app.services.openbb_terminal_extras._fetch_rest_results", side_effect=fake_rest), \
             patch("app.services.openbb_bridge._cache_get", return_value=None), \
             patch("app.services.openbb_terminal_extras._cache_get", return_value=None):
            m_st1.return_value.mode = "rest_api"
            m_st2.return_value.mode = "rest_api"

            q = fetch_openbb_quote("AAPL", provider="nasdaq")
            assert q.mode == "rest_api" and q.price == 230.0 and q.change_pct == 1.5

            # Cboe v5 only supports 1d/1m -> must send interval="1d" and resample locally to 2 weekly candles
            h = fetch_openbb_history("AAPL", provider="cboe", days=30, interval="1wk")
            assert h.mode == "rest_api" and h.provider == "cboe" and len(h.points) == 2
            assert h.points[0].high == 229.0 and h.points[0].close == 228.0

            nw = fetch_openbb_news("AAPL", provider="nasdaq", limit=3)
            assert nw.mode == "rest_api" and len(nw.items) == 1

            des = fetch_security_description("AAPL", provider="nasdaq")
            assert des.mode == "rest_api" and des.consensus_origin == "live"
            assert des.consensus is not None and des.consensus.buy_count == 28 and des.consensus.rating == "Compra Forte"
            assert des.dividends_origin == "live" and len(des.dividends) == 1

            mov = fetch_market_movers(provider="nasdaq")
            assert mov.mode == "rest_api" and mov.data_origin == "live"
            assert mov.gainers[0].symbol == "NVDA" and mov.gainers[0].change_pct == 6.2
            assert mov.losers[0].symbol == "BA" and mov.losers[0].change_pct == -4.1

            yc = fetch_yield_curve_and_macro(db, provider="federal_reserve")
            assert yc.mode == "rest_api" and yc.us_curve_origin == "live"
            assert yc.us_spread_10y_2y_bps == 40
            ff = next(s for s in yc.macro_stats if s.label == "Fed Funds Rate")
            assert ff.value == "4.25% – 4.50%" and "OpenBB v5 Live" in ff.detail

        # Verify zero v4 shared paths were called
        paths_only = [p for p, _ in called_paths]
        assert not any(p.startswith("/api/v1/equity/") or p.startswith("/api/v1/fixedincome/") for p in paths_only)
        assert "/api/v1/federal_reserve/yield_curve" in paths_only
        assert "/api/v1/federal_reserve/ny/effr" in paths_only
        assert "/api/v1/nasdaq/markets/movers" in paths_only
    finally:
        db.close()


def test_unknown_tickers_never_fabricate_wrong_sector_or_fake_financials(api_client):
    for sym in ("XYZ999", "MGLU3.SA", "KLBN11.SA"):
        rv = api_client.get(f"/api/openbb/peers/{sym}").json()
        assert rv["peers_available"] is False
        assert rv["sector"] == "Setor não mapeado"
        assert "ITUB4" not in [p["ticker"] for p in rv["peers"]]
        assert "HGLG11" not in [p["ticker"] for p in rv["peers"]]

    fa = api_client.get("/api/openbb/financials/XYZ999").json()
    assert fa["data_origin"] == "unavailable"
    assert fa["rows"] == []

    des = api_client.get("/api/openbb/description/XYZ999").json()
    assert des["found"] is False
    assert des["consensus"] is None

    term = api_client.get("/api/openbb/terminal/XYZ999?days=60").json()
    assert term["found"] is False
    assert term["history"]["points"] == []


def test_legacy_aliases_and_multicurrency_peers(api_client):
    for legacy, expected_sector in [
        ("EMBR3", "Aviação & Aeroespacial (Fabricantes)"),
        ("ERJ", "Aviação & Aeroespacial (Fabricantes)"),
        ("TRPL4", "Transmissão de Energia (BR)"),
        ("TRPL3", "Transmissão de Energia (BR)"),
        ("ELET3", "Geração & Integradas de Energia (BR)"),
        ("ELET6", "Geração & Integradas de Energia (BR)"),
        ("RRRP3", "Petróleo & Gás (E&P Brasil)"),
    ]:
        rv = api_client.get(f"/api/openbb/peers/{legacy}").json()
        assert rv["peers_available"] is True
        assert rv["sector"] == expected_sector
        assert any(p["is_target"] for p in rv["peers"])

    # Global peers must expose true currencies (EUR, CAD, USD, BRL) and flag mixed_currencies
    weg_rv = api_client.get("/api/openbb/peers/WEGE3.SA").json()
    cur_map = {p["symbol"]: p["currency"] for p in weg_rv["peers"]}
    assert cur_map["WEGE3.SA"] == "BRL"
    assert cur_map["SIE.DE"] == "EUR"
    assert cur_map["SU.PA"] == "EUR"
    assert weg_rv["mixed_currencies"] is True
    assert weg_rv["sector_median_ev_ebitda"] is not None
    assert weg_rv["sector_median_debt_ebitda"] is not None

    emb_rv = api_client.get("/api/openbb/peers/EMBJ3.SA").json()
    emb_cur = {p["symbol"]: p["currency"] for p in emb_rv["peers"]}
    assert emb_cur["AIR.PA"] == "EUR"
    assert emb_cur["BBD-B.TO"] == "CAD"
    assert emb_cur["BA"] == "USD"


def test_rv_filters_negative_and_extreme_multiples():
    pe_filtered = _filter_metric([-15.0, 0.0, 10.0, 20.0, 900.0, None], strictly_positive=True, max_val=200.0)
    assert pe_filtered == [10.0, 20.0]
    assert _avg(pe_filtered) == 15.0
    assert _median(pe_filtered) == 15.0


def test_debt_ebitda_separated_from_debt_to_equity(api_client):
    term = api_client.get("/api/openbb/terminal/BA?days=60").json()
    assert term["fundamentals"]["debt_to_equity"] is None
    assert term["fundamentals"]["debt_ebitda"] == 8.2


def test_comp_aligns_mixed_calendars_and_resolves_aliases(api_client):
    res = api_client.get("/api/openbb/compare?symbols=WEGE3.SA,AAPL,BTC-USD&days=90").json()
    assert len(res["series"]) == 3
    first_dates = {s["points"][0]["date"] for s in res["series"]}
    first_rets = {s["points"][0]["return_pct"] for s in res["series"]}
    assert len(first_dates) == 1
    assert first_rets == {0.0}

    alias_res = api_client.get("/api/openbb/compare?symbols=EMBR3.SA,^BVSP&days=60").json()
    assert alias_res["series"][0]["symbol"] == "EMBJ3.SA"


def test_impartial_mode_flag_and_ssrf_guard_and_b3_units(api_client):
    # Impartial mode skips portfolio overlay cleanly
    imp = api_client.get("/api/openbb/terminal/WEGE3.SA?days=60&include_portfolio=false").json()
    assert imp["portfolio_overlay"]["in_portfolio"] is False
    assert imp["portfolio_overlay"]["markers"] == []

    # SSRF guard blocks external non-whitelisted api_url
    bad = api_client.get("/api/openbb/status?api_url=http://169.254.169.254")
    assert bad.status_code == 400

    # B3 Units are acoes_br, NOT fiis
    assert infer_market_asset_class("TAEE11.SA") == "acoes_br"
    assert infer_market_asset_class("KLBN11.SA") == "acoes_br"
    assert infer_market_asset_class("HGLG11.SA") == "fiis"
    assert infer_currency_from_symbol("AIR.PA") == "EUR"
    assert infer_currency_from_symbol("BBD-B.TO") == "CAD"


def test_ycrv_and_most_origins(api_client):
    yc = api_client.get("/api/openbb/yield-curve").json()
    assert yc["br_curve_origin"] in ("live", "synthetic")
    assert yc["focus_origin"] in ("live", "reference")
    assert len(yc["focus_expectations"]) == 4
    assert all(pt["br_real_rate_pct"] is not None for pt in yc["curve"])
    assert all(pt["br_breakeven_pct"] is not None for pt in yc["curve"])
    assert yc["calendar_origin"] in ("live", "reference")
    # Calendar dates must never fall on weekends
    from datetime import date
    for ev in yc["calendar"]:
        assert date.fromisoformat(ev["date"]).weekday() < 5

    most = api_client.get("/api/openbb/movers").json()
    if most["mode"] == "fallback":
        assert most["data_origin"] == "synthetic"


def test_br_official_fisher_breakeven_and_tesouro_interpolation():
    from app.services.br_official_data import _interpolate_curve, compute_fisher_breakeven

    # Exact Fisher equation: (1.145 / 1.072) - 1 = 6.8097% -> 6.81%
    assert compute_fisher_breakeven(14.5, 7.2) == pytest.approx(6.81, abs=0.01)
    assert compute_fisher_breakeven(None, 7.2) is None

    pts = [(1.0, 12.0), (5.0, 14.0)]
    assert _interpolate_curve(pts, 3.0) == pytest.approx(13.0, abs=0.01)
    assert _interpolate_curve(pts, 0.25) == 12.0
    assert _interpolate_curve(pts, 10.0) == 14.0


def test_xirr_and_fx_performance_attribution(api_client):
    from datetime import date
    from app.services.performance import compute_xirr

    # Exact 10% annual return over 1 year
    r = compute_xirr([(date(2025, 1, 1), -1000.0), (date(2026, 1, 1), 1100.0)])
    assert r == pytest.approx(10.0, abs=0.15)

    perf = api_client.get("/api/portfolio/performance?period=all").json()
    m = perf["metrics"]
    assert m["xirr_annual_pct"] is not None
    assert m["twr_annual_pct"] is not None
    assert m["behavior_gap_pct"] == pytest.approx(m["xirr_annual_pct"] - m["twr_annual_pct"], abs=0.02)

    attr = perf["attribution"]
    assert attr is not None
    assert len(attr["by_class"]) >= 4
    # Exact algebraic identity: price + dividends + fx == total_pnl
    assert attr["total_pnl_brl"] == pytest.approx(
        attr["total_price_return_brl"] + attr["total_dividends_brl"] + attr["total_fx_effect_brl"],
        abs=0.05,
    )


def test_fundamental_pro_dupont_piotroski_altman_and_reverse_dcf(api_client):
    from app.services.fundamental_pro import compute_reverse_dcf

    # Round-trip test: DCF at 12% growth -> Reverse DCF must recover 12.0%
    val = api_client.post(
        "/api/study/valuation",
        json={
            "ticker": "WEGE3",
            "current_price": 50.0,
            "lpa": 2.5,
            "vpa": 6.0,
            "dpa": 1.0,
            "graham_multiplier": 22.5,
            "bazin_target_yield_pct": 6.0,
            "discount_rate_pct": 12.5,
            "growth_5y_pct": 12.0,
            "terminal_growth_pct": 4.5,
            "projection_years": 5,
        },
    ).json()
    dcf_price = next(m["fair_price"] for m in val["models"] if m["model"] == "dcf")
    rdcf = compute_reverse_dcf(
        current_price=dcf_price,
        base_fcf_per_share=2.5,
        discount_rate_pct=12.5,
        terminal_growth_pct=4.5,
        projection_years=5,
    )
    assert rdcf.implied_growth_5y_pct == pytest.approx(12.0, abs=0.05)
    assert val["reverse_dcf"] is not None
    assert len(val["sensitivity_matrix"]) == 25

    # FA quality diagnostics: non-financial corporate gets Z-score, bank gets nao_aplicavel
    weg_fa = api_client.get("/api/openbb/financials/WEGE3.SA").json()
    qd = weg_fa["quality_diagnostics"]
    assert qd is not None
    assert qd["dupont"]["dupont_roe_pct"] > 0
    assert qd["wacc_eva"]["wacc_pct"] > 0
    assert 0 <= qd["piotroski"]["score"] <= 9
    assert len(qd["piotroski"]["criteria"]) == 9
    assert qd["altman"]["zone"] in ("segura", "cinza", "alerta")

    itub_fa = api_client.get("/api/openbb/financials/ITUB4.SA").json()
    assert itub_fa["quality_diagnostics"]["altman"]["zone"] == "nao_aplicavel"


def test_terminal_ern_and_own_endpoints_and_v5_rest(api_client):
    # Offline reference behavior
    ern = api_client.get("/api/openbb/earnings/WEGE3.SA").json()
    assert len(ern["quarters"]) == 8
    assert ern["beat_rate_pct"] is not None

    ern_unknown = api_client.get("/api/openbb/earnings/XYZ999").json()
    assert ern_unknown["data_origin"] == "unavailable"
    assert ern_unknown["quarters"] == []

    # OWN never fabricates fake insiders/institutional holders offline
    own_off = api_client.get("/api/openbb/ownership/AAPL").json()
    assert own_off["data_origin"] == "unavailable"
    assert own_off["holders"] == [] and own_off["insiders"] == []

    # Live OpenBB v5 REST API mapping for ERN & OWN
    from app.services.openbb_terminal_extras import fetch_earnings_analysis, fetch_ownership_analysis

    def fake_rest(url: str, path: str, params: dict | None = None):
        if path == "/api/v1/nasdaq/equity/fundamental/historical_eps":
            return [
                {"fiscal_period_ending": "2025-09-30", "date": "2025-10-30", "eps_estimated": 1.60, "eps_actual": 1.72, "surprise_percent": 7.5},
                {"fiscal_period_ending": "2025-12-31", "date": "2026-01-30", "eps_estimated": 2.35, "eps_actual": 2.40, "surprise_percent": 2.13},
            ]
        if path == "/api/v1/nasdaq/equity/estimates/price_target":
            return [{"published_date": "2026-01-31", "analyst_firm": "Morgan Stanley", "rating_current": "Overweight", "price_target": 275.0, "price_target_previous": 255.0}]
        if path == "/api/v1/nasdaq/equity/ownership/institutional":
            return [{"owner_name": "Vanguard Group Inc", "shares_held": 1_300_000_000, "shares_change_percent": 0.012, "market_value": 299e9, "date": "2025-12-31"}]
        if path == "/api/v1/nasdaq/equity/ownership/insider_trading":
            return [{"transaction_date": "2026-01-15", "owner_name": "Tim Cook", "owner_title": "CEO", "acquisition_or_disposition": "A", "securities_transacted": 10000, "transaction_price": 225.0}]
        if path == "/api/v1/nasdaq/equity/ownership/short_interest":
            return [{"settlement_date": "2026-01-15", "current_short_position": 115_000_000, "change_pct": -0.03, "days_to_cover": 2.4}]
        if path == "/api/v1/sec/segment_revenue":
            return [{"name": "Products vs Services", "text": "iPhone: $201B, Services: $96B"}]
        return []

    with patch("app.services.openbb_terminal_extras.get_openbb_status") as m_st, \
         patch("app.services.openbb_terminal_extras._fetch_rest_results", side_effect=fake_rest), \
         patch("app.services.openbb_terminal_extras._cache_get", return_value=None):
        m_st.return_value.mode = "rest_api"

        ern_live = fetch_earnings_analysis("AAPL", provider="nasdaq")
        assert ern_live.data_origin == "live" and ern_live.beat_rate_pct == 100.0
        assert len(ern_live.revisions) == 1 and ern_live.revisions[0].analyst_firm == "Morgan Stanley"

        own_live = fetch_ownership_analysis("AAPL", provider="nasdaq")
        assert own_live.data_origin == "live"
        assert own_live.holders[0].owner_name == "Vanguard Group Inc"
        assert own_live.insiders[0].side == "compra" and own_live.insider_net_sentiment == "comprador"
        assert len(own_live.short_interest) == 1 and len(own_live.segments) == 1
