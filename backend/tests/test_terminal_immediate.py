"""Terminal: chart before the rest, saved yield curve, slow sources in the background and results of B3 companies."""

from datetime import date, timedelta
import threading
import time

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import CvmQuarterResult, CvmStatementCache, SourceSnapshot
from app.schemas import OpenBBFundamentalsOut, OpenBBHistoryOut, OpenBBHistoryPoint, OpenBBNewsOut, OpenBBQuoteOut
from app.services import br_official_data, http, openbb_bridge, openbb_terminal_extras as extras
from app.services.cvm_quarterly import list_quarters, parse_itr_zip_bytes, save_quarters
from app.services.slow_sources import SlowSources
from tests.test_cvm_quarterly_and_announcements import WEG, annual, itr


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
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
        app.dependency_overrides.clear()


# ---- chart first ----


@pytest.fixture()
def feeds(monkeypatch):
    asked = []

    def quote(sym, *_):
        asked.append("quote")
        return OpenBBQuoteOut(symbol=sym, provider="x", mode="fallback", currency="USD", price=90.0)

    def fundamentals(sym, *_):
        asked.append("fundamentals")
        return OpenBBFundamentalsOut(symbol=sym, provider="x", mode="fallback", eps=4.0, book_value_per_share=10.0, dividend_yield_pct=2.0)

    def history(sym, *_):
        asked.append("history")
        points = [OpenBBHistoryPoint(date=f"2026-12-{d:02d}", close=80.0 + d) for d in range(1, 11)]
        return OpenBBHistoryOut(symbol=sym, provider="x (yahoo_fallback)", mode="fallback", points=points)

    def news(sym, *_):
        asked.append("news")
        return OpenBBNewsOut(symbol=sym, provider="x", mode="fallback", items=[])

    for name, fn in (("quote", quote), ("fundamentals", fundamentals), ("history", history), ("news", news)):
        monkeypatch.setattr(openbb_bridge, f"fetch_openbb_{name}", fn)
    return asked


def test_chart_does_not_ask_for_indicators_or_news(client, feeds):
    body = client.get("/api/openbb/terminal/ZZZZ?only_chart=true").json()
    assert sorted(feeds) == ["history", "quote"]
    assert body["fundamentals"] is None and body["news"] is None
    assert len(body["history"]["points"]) == 10 and body["quote"]["price"] == 90.0 and body["data_origin"] == "live"


def test_chart_plus_details_equals_the_whole_answer(client, feeds):
    whole = client.get("/api/openbb/terminal/ZZZZ").json()
    chart = client.get("/api/openbb/terminal/ZZZZ?only_chart=true").json()
    details = client.get("/api/openbb/terminal/ZZZZ/details").json()
    assert {**chart, **details} == whole
    assert whole["graham_fair_price"] == 30.0  # (22.5 * 4 * 10) ** 0.5
    assert whole["bazin_fair_price"] == 30.0  # 2% of 90 = 1.80 a year; 1.80 / 6%


# ---- automatic source ----


def test_auto_provider_goes_to_sec_while_nasdaq_rests(monkeypatch):
    asked = []
    monkeypatch.setattr(openbb_bridge, "_probe_rest_api", lambda *a, **k: {
        "reachable": True, "available_providers": [], "api_version": "v5", "openbb_routers_installed": True})
    monkeypatch.setattr(openbb_bridge, "_fetch_rest_results", lambda url, path, params=None, **k: asked.append(path) or [])
    openbb_bridge.fetch_openbb_fundamentals("AAPL", "auto")
    assert not any("/sec/" in p for p in asked)
    for _ in range(3):
        openbb_bridge.PROVIDERS.failed("nasdaq")
    openbb_bridge.fetch_openbb_fundamentals("AAPL", "auto")
    assert any("/sec/income_statement" in p for p in asked)
    asked.clear()
    openbb_bridge.fetch_openbb_fundamentals("MSFT", "nasdaq")
    assert not any("/sec/" in p for p in asked)  # chosen by hand: respected


# ---- slow sources ----


def test_slow_source_answers_later_and_keeps_the_last_value():
    sources, gate, answers = SlowSources(), threading.Event(), iter([[1], None])

    def load():
        gate.wait(5)
        return next(answers)

    ask = lambda ttl=100.0, grace=0.0: sources.collect({("a",): (load, ttl)}, grace)  # noqa: E731
    started = time.monotonic()
    assert ask() == ({}, [("a",)]) and ask() == ({}, [("a",)])  # the second call does not start another read
    assert time.monotonic() - started < 1
    gate.set()
    assert ask(grace=5.0) == ({("a",): [1]}, [])
    assert ask() == ({("a",): [1]}, [])
    ask(ttl=0.0)  # too old: reads again, fails, and the last value stays
    for _ in range(100):
        values, pending = ask(ttl=0.0)
        if not pending:
            break
        time.sleep(0.01)
    assert (values, pending) == ({("a",): [1]}, [])  # and a source that has just failed is not asked again


def test_slow_source_that_raises_is_only_missing():
    def load():
        raise httpx.ConnectError("x")

    assert SlowSources().collect({("a",): (load, 1.0)}, grace=5.0) == ({}, [])


# ---- yield curve ----


def tesouro_lines(day):
    head = "Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha"
    rows = [("Tesouro Prefixado", 2, "13,00"), ("Tesouro Prefixado", 5, "13,50"), ("Tesouro IPCA+", 3, "7,00"), ("Tesouro IPCA+", 9, "7,20")]
    return [head] + [f"{kind};{day + timedelta(days=365 * y):%d/%m/%Y};{day:%d/%m/%Y};{rate};{rate};1;1;1" for kind, y, rate in rows]


@pytest.fixture()
def tesouro(monkeypatch):
    """Site that only answers when ``gate`` opens."""
    state = {"gate": threading.Event(), "day": date.today(), "asked": 0}

    def answer(request):
        if "tesourotransparente" not in request.url.host:
            raise httpx.ConnectError("down", request=request)
        state["asked"] += 1
        state["gate"].wait(5)
        return httpx.Response(200, text="\n".join(tesouro_lines(state["day"])))

    client = httpx.Client(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(http, "shared_client", lambda: client)
    yield state
    state["gate"].set()


def curve(db):
    return extras.fetch_yield_curve_and_macro(db, wait=False)


def until_read(db):
    for _ in range(200):
        out = curve(db)
        if "tesouro" not in out.pending:
            return out
        time.sleep(0.02)
    raise AssertionError("never read")


def test_curve_is_saved_and_opens_at_once_after_a_restart(db, tesouro):
    first = curve(db)
    assert first.br_curve_origin == "unavailable" and "tesouro" in first.pending and "Lendo a curva" in first.br_curve_note
    tesouro["gate"].set()
    read = until_read(db)
    assert read.br_curve_origin == "live" and read.curve[3].br_rate_pct == pytest.approx(13.0, abs=0.01)
    assert db.get(SourceSnapshot, "tesouro_curve").reference_date == date.today()

    # The app starts again, with the site slow
    br_official_data._BR_CACHE.clear()
    extras.SLOW_SOURCES.reset()
    tesouro["gate"].clear()
    started = time.monotonic()
    again = curve(db)
    assert time.monotonic() - started < 0.7
    assert again.br_curve_origin == "cached" and "tesouro" in again.pending
    assert [p.br_rate_pct for p in again.curve] == [p.br_rate_pct for p in read.curve]
    assert br_official_data.last_known_nominal_rate("10A") == read.curve[-1].br_rate_pct
    tesouro["gate"].set()
    assert until_read(db).br_curve_origin == "live"


def test_old_saved_curve_is_not_used(db, tesouro):
    tesouro["gate"].set()
    until_read(db)
    db.get(SourceSnapshot, "tesouro_curve").reference_date = date.today() - timedelta(days=16)
    db.commit()
    br_official_data._BR_CACHE.clear()
    br_official_data.restore_tesouro_curve(db)
    assert br_official_data.cached_tesouro_curve() is None


def test_site_down_ends_the_waiting(db):
    out = until_read(db)
    assert out.br_curve_origin == "unavailable" and out.pending == [] and "indisponível" in out.br_curve_note


# ---- results of B3 companies ----


def test_quarters_and_the_fourth_by_difference(db):
    annual(db)  # 2025: revenue 1100, profit 110; until September: 800 and 80
    save_quarters(db, parse_itr_zip_bytes(itr(), {WEG}), {WEG: ["WEGE3"]})
    rows = list_quarters(db, "WEGE3.SA")
    assert [(r.reference_date.isoformat(), r.revenue, r.net_income) for r in rows] == [
        ("2025-09-30", 300, 25), ("2025-12-31", 300, 30), ("2026-09-30", 320, 32)]
    last = rows[-1]
    assert (last.net_margin_pct, last.revenue_growth_pct, last.net_income_growth_pct) == (10.0, 6.7, 28.0)
    assert rows[0].revenue_growth_pct is None


def test_fourth_quarter_comes_with_the_next_annual_report(db):
    annual(db, year=2026, revenue=1250.0, net_income=130.0)
    save_quarters(db, parse_itr_zip_bytes(itr(), {WEG}), {WEG: ["WEGE3"]})
    assert db.get(CvmQuarterResult, ("WEGE3", date(2026, 12, 31))).net_income == 40  # 130 - 90
    assert db.get(CvmQuarterResult, ("WEGE3", date(2025, 12, 31))) is None


def test_half_year_figures_are_not_taken_for_a_quarter(db):
    out = parse_itr_zip_bytes(itr(ref="2026-06-30", quarter="2026-01-01"), {WEG})[WEG]
    assert out["quarters"] == {}


def test_growth_from_a_loss_is_not_a_percentage(db):
    db.add_all([CvmQuarterResult(ticker="WEGE3", reference_date=date(y, 3, 31), revenue=10, net_income=n) for y, n in ((2025, -5), (2026, 4))])
    db.commit()
    assert list_quarters(db, "WEGE3")[-1].net_income_growth_pct is None


@pytest.mark.parametrize("symbol, sync, text", [
    ("WEGE3.SA", True, "ainda não foram baixados"), ("HGLG11.SA", False, "Fundos imobiliários"), ("ABCD3.SA", False, "não está entre elas")])
def test_results_explain_why_they_are_empty(client, symbol, sync, text):
    body = client.get(f"/api/openbb/earnings/{symbol}").json()
    assert body["official_quarters"] == [] and body["data_origin"] == "unavailable"
    assert body["needs_cvm_sync"] is sync and text in body["note"]


def test_statements_ask_for_a_sync_only_when_it_helps():
    note = lambda s: extras.fetch_financial_statements(s).note  # noqa: E731
    assert "Atualizar balanços (CVM)" in note("WEGE3.SA") and "Atualizar balanços (CVM)" in note("ELET3.SA")  # now AXIA3
    assert "Fundos imobiliários" in note("HGLG11.SA") and "não está entre elas" in note("BOVA11.SA")


def test_results_of_a_synced_company(client, db):
    annual(db)
    save_quarters(db, parse_itr_zip_bytes(itr(), {WEG}), {WEG: ["WEGE3"]})
    body = client.get("/api/openbb/earnings/WEGE3.SA").json()
    assert body["data_origin"] == "live" and body["note"] is None and len(body["official_quarters"]) == 3
    assert db.query(CvmStatementCache).count() == 1
