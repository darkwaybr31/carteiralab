"""External feeds: request format, field mapping and behavior when a source fails. Payloads copy real responses."""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import MarketIndicator
from app.services import br_official_data, openbb_bridge, openbb_terminal_extras as extras, quant_lab
from app.services.market_data import list_stale_indicators

TENORS = [("3M", 0.25), ("2A", 2.0), ("5A", 5.0), ("10A", 10.0)]


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def serve(monkeypatch, handler):
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda self, request: handler(request))


# --- Focus and Tesouro ---------------------------------------------------------------------------------------


def test_focus_url_encoding(monkeypatch):
    year = date.today().year + 1

    def handler(request):
        query = request.url.query.decode()
        if "+" in query:  # what the real API does
            return httpx.Response(400, text="The URI is malformed.")
        assert "C%C3%A2mbio" in query and "PIB%20Total" in query
        rows = [
            {"Indicador": "Selic", "Data": "2026-12-18", "DataReferencia": str(year), "Mediana": 12.75},
            {"Indicador": "Selic", "Data": "2026-12-11", "DataReferencia": str(year), "Mediana": 13.0},
            {"Indicador": "PIB Total", "Data": "2026-12-18", "DataReferencia": str(year), "Mediana": 0.6},
        ]
        return httpx.Response(200, json={"value": rows})

    serve(monkeypatch, handler)
    rows, origin = br_official_data.fetch_bcb_focus_expectations()
    row = next(r for r in rows if r.year == year)
    assert origin == "live" and (row.selic_pct, row.pib_pct, row.ipca_pct) == (12.75, 0.6, None)


def test_focus_failure_returns_nothing():
    assert br_official_data.fetch_bcb_focus_expectations() == ([], "unavailable")


def tesouro_csv(base: date) -> str:
    def line(kind, years, rate, day=base):
        maturity = base + timedelta(days=round(years * 365.25))
        return f"{kind};{maturity:%d/%m/%Y};{day:%d/%m/%Y};{str(rate).replace('.', ',')};0,00;1,00;1,00;1,00"

    old = base - timedelta(days=1)
    return "\n".join([
        "Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha",
        line("Tesouro Prefixado", 0.03, 99.0),  # matures in days: not a point of the curve
        line("Tesouro Prefixado", 2, 13.5),
        line("Tesouro Prefixado", 5, 14.0),
        line("Tesouro Prefixado com Juros Semestrais", 2, 50.0),  # a zero-coupon bond covers this maturity
        line("Tesouro Prefixado com Juros Semestrais", 10, 14.5),
        line("Tesouro IPCA+", 2.4, 7.0),
        line("Tesouro IPCA+", 10, 7.5),
        line("Tesouro Renda+ Aposentadoria Extra", 3, 88.0),
        line("Tesouro Prefixado", 3, 77.0, old),
    ])


def test_tesouro_curve_uses_the_newest_day(monkeypatch):
    base = date.today() - timedelta(days=2)
    serve(monkeypatch, lambda request: httpx.Response(200, text=tesouro_csv(base)))
    curve, origin, note = br_official_data.fetch_tesouro_direto_yield_curve(13.65, TENORS)
    assert origin == "live" and f"{base:%d/%m/%Y}" in note
    assert [curve[t]["nominal"] for t in ("2A", "5A", "10A")] == [13.5, 14.0, 14.5]
    assert curve["3M"]["nominal"] < 13.65  # between the CDI and the first bond
    assert curve["3M"]["real"] is None  # no IPCA+ bond is that short
    assert (curve["2A"]["real"], curve["10A"]["real"]) == (7.0, 7.5)
    assert curve["10A"]["breakeven"] == br_official_data.compute_fisher_breakeven(14.5, 7.5)


def test_tesouro_curve_is_not_anchored_to_a_reference_cdi(monkeypatch):
    serve(monkeypatch, lambda request: httpx.Response(200, text=tesouro_csv(date.today())))
    assert br_official_data.fetch_tesouro_direto_yield_curve(None, TENORS)[0]["3M"]["nominal"] == 13.5


@pytest.mark.parametrize("response", [
    httpx.Response(410), httpx.Response(200, text="<html>erro</html>"),
    httpx.Response(200, text=tesouro_csv(date.today() - timedelta(days=60))),
])
def test_tesouro_failure_or_stale_file_gives_no_curve(monkeypatch, response):
    serve(monkeypatch, lambda request: response)
    curve, origin, _ = br_official_data.fetch_tesouro_direto_yield_curve(13.65, TENORS)
    assert origin == "unavailable" and all(point["nominal"] is None for point in curve.values())


def test_tesouro_keeps_the_last_good_curve(monkeypatch):
    serve(monkeypatch, lambda request: httpx.Response(200, text=tesouro_csv(date.today())))
    good, _, _ = br_official_data.fetch_tesouro_direto_yield_curve(13.65, TENORS)
    stamp, value = br_official_data._BR_CACHE["tesouro_curve"]
    br_official_data._BR_CACHE["tesouro_curve"] = (stamp - 7200, value)
    serve(monkeypatch, lambda request: httpx.Response(503))
    assert br_official_data.fetch_tesouro_direto_yield_curve(13.65, TENORS)[:2] == (good, "cached")


# --- Yahoo quotes --------------------------------------------------------------------------------------------


def chart(closes, last_trade, gmtoffset=-10800, price=None):
    """closes: (datetime UTC, close) per session."""
    return {
        "meta": {
            "regularMarketPrice": price or closes[-1][1], "chartPreviousClose": 38.91,
            "regularMarketTime": last_trade.timestamp(), "gmtoffset": gmtoffset,
        },
        "timestamp": [d.timestamp() for d, _ in closes],
        "indicators": {"quote": [{"close": [c for _, c in closes]}]},
    }


def utc(day, hour):
    return datetime(2026, 12, day, hour, tzinfo=timezone.utc)


def test_quote_previous_close():
    week = [(utc(d, 13), c) for d, c in ((17, 40.09), (18, 40.69), (21, 41.57), (22, 40.8), (23, 41.04))]
    assert openbb_bridge.yahoo_price_and_change(chart(week, utc(23, 21))) == (41.04, 0.59)
    # The bar of the current session may still be missing or empty
    assert openbb_bridge.yahoo_price_and_change(chart(week[:-1], utc(23, 21), price=41.04)) == (41.04, 0.59)
    pending = [*week[:-1], (utc(23, 13), None)]
    assert openbb_bridge.yahoo_price_and_change(chart(pending, utc(23, 21), price=41.04)) == (41.04, 0.59)
    # Tokyo: the session of the 23rd starts on the 23rd at 00:00 UTC
    tokyo = [(utc(22, 0), 100.0), (utc(23, 0), 102.0)]
    assert openbb_bridge.yahoo_price_and_change(chart(tokyo, utc(23, 6), gmtoffset=32400))[1] == 2.0
    assert openbb_bridge.yahoo_price_and_change(chart(week[-1:], utc(23, 21)))[1] is None


def test_radar_uses_real_quotes_and_declares_no_volume(monkeypatch):
    def handler(request):
        assert request.url.path == "/v7/finance/spark"
        symbols = request.url.params["symbols"].split(",")
        assert len(symbols) <= 20
        up = chart([(utc(22, 13), 10.0), (utc(23, 13), 11.0)], utc(23, 21))
        down = chart([(utc(22, 13), 10.0), (utc(23, 13), 9.5)], utc(23, 21))
        rows = [{"symbol": s, "response": [down if s == "VALE3.SA" else up]} for s in symbols if s != "BA"]
        return httpx.Response(200, json={"spark": {"result": rows}})

    serve(monkeypatch, handler)
    movers = extras.fetch_market_movers()
    assert (movers.provider, movers.data_origin, movers.most_active) == ("yahoo", "live", [])
    assert [(m.symbol, m.change_pct) for m in movers.losers] == [("VALE3.SA", -5.0)]
    assert movers.gainers[0].change_pct == 10.0 and "BA" not in {m.symbol for m in movers.heatmap}


# --- OpenBB v5 -----------------------------------------------------------------------------------------------

FEEDS = {
    "/api/v1/federal_reserve/cleveland/inflation_nowcast": [
        {"date": "2026-11-01", "CPI Inflation": 0.31, "Actual CPI Inflation": 0.3},
        {"date": "2026-12-01", "CPI Inflation": 0.0216, "Core CPI Inflation": 0.24},
    ],
    "/api/v1/federal_reserve/ny/corporate_bond_distress": [{"date": "2026-12-18", "market": 0.23, "high_yield": 0.21}],
    "/api/v1/federal_reserve/ny/sofr": [{"date": "2026-12-23", "rate": 0.0419}],
    "/api/v1/federal_reserve/ny/supply_chain_pressure": [{"date": "2026-11-30", "gscpi": 1.0787}],
    "/api/v1/oecd/composite_leading_indicator": [{"date": "2026-11-01", "value": 99.8069, "country": "G20"}],
    "/api/v1/ecb/yield_curve": [{"maturity": "year_10", "rate": 0.027}, {"maturity": "year_2", "rate": 0.022}],
    "/api/v1/nasdaq/economy/calendar": [
        {"date": "2026-12-28", "country": "China", "event": "PMI", "importance": "high"},
        {"date": "2026-12-29", "country": "United States", "event": "Payroll", "importance": "high"},
        {"date": "2026-12-29", "country": "Narnia Republic", "event": "CPI"},
    ],
}


@pytest.fixture()
def openbb(monkeypatch):
    calls = []

    def rest(url, path, params=None, timeout=10.0):
        calls.append((path, params or {}, timeout))
        return FEEDS.get(path, [])

    status = SimpleNamespace(mode="rest_api")
    for module in (extras, quant_lab):
        monkeypatch.setattr(module, "get_openbb_status", lambda *a: status)
        monkeypatch.setattr(module, "_fetch_rest_results", rest)
    return calls


def test_nowcast_real_keys(db, openbb):
    report = extras.fetch_yield_curve_and_macro(db)
    cards = {c.key: c for c in report.nowcast_indicators}
    assert {k: c.value for k, c in cards.items()} == {
        "gdpnow": "—", "inflation_nowcast": "+0.02%", "sofr": "4.19%", "gscpi": "+1.08 σ", "cmdi": "0.23", "oecd_cli": "99.8",
    }
    assert cards["inflation_nowcast"].unit == "CPI no mês" and cards["cmdi"].origin == "live"
    assert cards["gdpnow"].origin == "unavailable"


def test_euro_curve_never_feeds_the_us_curve(db, openbb):
    report = extras.fetch_yield_curve_and_macro(db, provider="ecb")
    ten = next(p for p in report.curve if p.maturity == "10A")
    assert (ten.eu_rate_pct, ten.us_rate_pct) == (2.7, None)
    assert (report.eu_curve_origin, report.us_curve_origin, report.us_spread_10y_2y_bps) == ("live", "unavailable", None)


def test_calendar_keeps_the_real_country(db, openbb):
    assert [e.country for e in extras.fetch_yield_curve_and_macro(db).calendar] == ["CN", "US", "Narnia Republi"]


def test_macro_feeds_are_cached_only_when_they_answer(db, openbb):
    extras.fetch_yield_curve_and_macro(db)
    first = [path for path, _, _ in openbb]
    extras.fetch_yield_curve_and_macro(db)
    again = [path for path, _, _ in openbb][len(first):]
    assert "/api/v1/federal_reserve/ny/sofr" not in again and "/api/v1/federal_reserve/atlanta/gdpnow" in again
    assert all(timeout >= 20 for path, _, timeout in openbb if "federal_reserve" in path)


# Parameters accepted by OpenBB v5 (from its OpenAPI spec); `provider` is mandatory for movers
ACCEPTED = {
    "/api/v1/nasdaq/markets/movers": {"provider": {"nasdaq"}, "category": {"most_advanced", "most_declined", "most_active_share_volume"}},
    "/api/v1/tmx/markets/movers": {"provider": {"tmx"}, "category": {"gainers", "losers"}},
    "/api/v1/famafrench/factors": {"region": {"america"}, "factor": {"5_factors"}, "frequency": {"monthly"}},
}


def test_openbb_params_against_spec(openbb):
    extras.fetch_market_movers(provider="nasdaq")
    extras.fetch_market_movers(provider="tmx")
    quant_lab._fetch_openbb_famafrench_monthly(None)
    checked = set()
    for path, params, _ in openbb:
        if path in ACCEPTED:
            checked.add(path)
            for name, values in ACCEPTED[path].items():
                assert params.get(name) in values, (path, name, params)
    assert checked == set(ACCEPTED)


def test_movers_are_split_by_sign_when_the_source_mixes_them(openbb, monkeypatch):
    mixed = [
        {"symbol": "CNQ", "price": 40.0, "change_percent": 0.0046},
        {"symbol": "HNU", "price": 5.0, "change_percent": -0.0419},
        {"symbol": "XYZ", "price": 1.0, "change_percent": 1.5},
    ]
    monkeypatch.setitem(FEEDS, "/api/v1/tmx/markets/movers", mixed)
    movers = extras.fetch_market_movers(provider="tmx")
    assert [(m.symbol, m.change_pct) for m in movers.gainers] == [("XYZ", 150.0), ("CNQ", 0.46)]
    assert [m.symbol for m in movers.losers] == ["HNU"] and movers.provider == "tmx"


def test_tmx_weekly_history_uses_its_own_interval(monkeypatch):
    seen = []
    monkeypatch.setattr(openbb_bridge, "get_openbb_status", lambda *a: SimpleNamespace(mode="rest_api"))
    monkeypatch.setattr(openbb_bridge, "_fetch_rest_results", lambda u, path, params=None: seen.append((path, params)) or [])
    openbb_bridge.fetch_openbb_history("RY.TO", provider="tmx", interval="1wk")
    assert [p["interval"] for path, p in seen if path == "/api/v1/tmx/equity/historical"] == ["1W"]


def test_crypto_never_uses_the_equity_quote_route(monkeypatch):
    seen = []
    monkeypatch.setattr(openbb_bridge, "get_openbb_status", lambda *a: SimpleNamespace(mode="rest_api"))
    monkeypatch.setattr(openbb_bridge, "_fetch_rest_results", lambda u, path, params=None: seen.append(path) or [{"last_price": 1.0}])
    openbb_bridge.fetch_openbb_quote("BTC-USD")
    openbb_bridge.fetch_openbb_fundamentals("BTC-USD")
    assert seen == []


# --- Stale indicators ----------------------------------------------------------------------------------------


def test_indicators_without_a_fresh_source_are_reported(db):
    start = datetime.now(timezone.utc)
    assert list_stale_indicators(db, start - timedelta(days=1)) == ["Dólar", "CDI", "IPCA"]
    cdi = db.get(MarketIndicator, "CDI_ANNUAL")
    cdi.source, cdi.updated_at = "bcb", datetime.now(timezone.utc)
    db.commit()
    db.expire_all()
    assert list_stale_indicators(db, start) == ["Dólar", "IPCA"]
