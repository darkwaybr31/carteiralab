"""The Screener, the Terminal and the peer table must show the same figures for the same asset."""

from datetime import date

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Asset, CvmStatementCache, HistoricalPrice, SplitEvent
from app.schemas import OpenBBFundamentalsOut, OpenBBQuoteOut
from app.services import market_data, openbb_bridge, openbb_terminal_extras
from app.services.fundamentals import Fundamentals
from app.services.market_data import YahooHistory
from app.services.openbb_bridge import align_fundamentals, fetch_terminal_snapshot
from app.services.openbb_terminal_extras import fetch_financial_statements, fetch_peer_comparison
from app.services.screener import SCREENER_UNIVERSE, list_screener_items

FIELDS = ("pe_ratio", "pb_ratio", "ev_ebitda", "dividend_yield_pct", "roe_pct")


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def statement(db, ticker, **values):
    defaults = dict(
        cnpj="1", company_name=ticker, fiscal_year=2025, revenue=40.0, ebitda=10.0, net_income=8.0, net_income_parent=7.5,
        equity_parent=25.0, net_debt=5.0, dividends_paid=3.0, shares=5e9,
    )
    db.add(CvmStatementCache(ticker=ticker, **{**defaults, **values}))
    db.commit()


def close(db, symbol, price, day=date(2026, 12, 23)):
    db.add(HistoricalPrice(symbol=symbol, price_date=day, close_price=price, source="yahoo"))
    db.commit()


def screener(db, ticker):
    return next(i for i in list_screener_items(db) if i.ticker == ticker)


def peer(db, ticker):
    return next(p for p in fetch_peer_comparison(ticker, db=db).peers if p.ticker == ticker)


def figures(obj):
    return tuple(getattr(obj, f) for f in FIELDS)


def catalog(ticker):
    return next(r for r in SCREENER_UNIVERSE if r["ticker"] == ticker)


@pytest.mark.parametrize("with_cvm", [True, False])
def test_same_figures_on_every_screen(db, with_cvm):
    if with_cvm:
        statement(db, "WEGE3")
    close(db, "WEGE3.SA", 99.0, date(2026, 1, 5))
    close(db, "WEGE3.SA", 30.0)
    item, snap, row = screener(db, "WEGE3"), fetch_terminal_snapshot(db, "WEGE3.SA"), peer(db, "WEGE3")
    assert item.price == snap.quote.price == row.price == 30.0
    assert figures(item) == figures(snap.fundamentals) == figures(row)
    source = "CVM 2025" if with_cvm else "Catálogo"
    assert item.fundamentals_source == snap.fundamentals.provider == row.fundamentals_source == source
    assert not item.price_from_catalog and not row.price_from_catalog
    assert (snap.fundamentals.eps, snap.fundamentals.book_value_per_share) == (item.lpa, item.vpa)
    if with_cvm:
        assert figures(item) == (20.0, 6.0, 15.5, 2.0, 30.0)
        assert snap.graham_fair_price == pytest.approx((22.5 * 1.5 * 5.0) ** 0.5, abs=0.01)
        assert snap.bazin_fair_price == pytest.approx(0.6 / 0.06)


def test_portfolio_price_wins_over_the_stored_close(db):
    close(db, "WEGE3.SA", 30.0)
    db.add(Asset(ticker="WEGE3", name="WEG", asset_class="acoes_br", currency="BRL", last_price=33.0, yahoo_symbol="WEGE3.SA"))
    db.commit()
    assert screener(db, "WEGE3").price == fetch_terminal_snapshot(db, "WEGE3.SA").quote.price == 33.0


def test_live_quote_moves_the_multiples_and_the_cache_stays_clean(db, monkeypatch):
    statement(db, "WEGE3")
    cached = OpenBBFundamentalsOut(symbol="WEGE3.SA", provider="x (catalog_fallback)", mode="fallback", pe_ratio=99.0)
    monkeypatch.setattr(openbb_bridge, "fetch_openbb_fundamentals", lambda *a: cached)
    monkeypatch.setattr(
        openbb_bridge, "fetch_openbb_quote",
        lambda *a: OpenBBQuoteOut(symbol="WEGE3.SA", provider="yahoo", mode="fallback", price=45.0),
    )
    snap = fetch_terminal_snapshot(db, "WEGE3.SA")
    assert snap.fundamentals.pe_ratio == 30.0 and snap.quote.price == 45.0
    assert cached.pe_ratio == 99.0


def test_live_provider_beats_the_catalog_but_not_the_cvm_report(db):
    live = OpenBBFundamentalsOut(symbol="WEGE3.SA", provider="yfinance", mode="sdk", pe_ratio=41.0)
    assert align_fundamentals(Fundamentals(db), live, "WEGE3.SA", 30.0) == (live, None)
    statement(db, "WEGE3")
    aligned, _ = align_fundamentals(Fundamentals(db), live, "WEGE3.SA", 30.0)
    assert (aligned.pe_ratio, aligned.provider) == (20.0, "CVM 2025")


def test_company_outside_the_catalog_uses_cvm(db):
    empty = OpenBBFundamentalsOut(symbol="ZZZZ3.SA", provider="x", mode="fallback")
    assert align_fundamentals(Fundamentals(db), empty, "ZZZZ3.SA", 30.0) == (empty, None)
    statement(db, "ZZZZ3")
    assert align_fundamentals(Fundamentals(db), empty, "ZZZZ3.SA", 30.0)[0].pe_ratio == 20.0
    statement(db, "YYYY3", shares=None)  # a report without share count gives no per-share figure
    assert align_fundamentals(Fundamentals(db), empty, "YYYY3.SA", 30.0) == (empty, None)


def test_split_known_twice_counts_once(db):
    statement(db, "WEGE3")
    db.add(SplitEvent(symbol="WEGE3.SA", event_date=date(2026, 5, 4), factor=2.0))
    db.commit()
    out = Fundamentals(db).effective(catalog("WEGE3"), 15.0, [(date(2026, 5, 4), 2.0)])
    assert (out["lpa"], out["pe_ratio"]) == (0.75, 20.0)
    fresh = Fundamentals(db).effective(catalog("WEGE3"), 5.0, [(date(2026, 5, 4), 2.0), (date(2026, 9, 1), 3.0)])
    assert (fresh["lpa"], fresh["pe_ratio"]) == (0.25, 20.0)


def test_peers_without_a_quote_stay_whole(db):
    statement(db, "WEGE3")
    row = peer(db, "WEGE3")
    assert row.price_from_catalog and row.fundamentals_source == "Catálogo"
    assert (row.price, row.pe_ratio) == (catalog("WEGE3")["price"], catalog("WEGE3")["pe_ratio"])


def test_peers_follow_the_market_and_a_new_cvm_sync(db, monkeypatch):
    monkeypatch.setattr(
        openbb_terminal_extras, "fetch_market_facts",
        lambda symbols: {s: YahooHistory([(date(2026, 12, 23), 30.0)], []) for s in symbols},
    )
    assert peer(db, "WEGE3").fundamentals_source == "Catálogo"
    statement(db, "WEGE3")
    assert (peer(db, "WEGE3").fundamentals_source, peer(db, "WEGE3").pe_ratio) == ("CVM 2025", 20.0)


def test_refresh_stores_quotes_of_the_catalog(db, monkeypatch):
    asked = []

    def history(client, symbol, start):
        asked.append(symbol)
        return YahooHistory([(date(2026, 12, 22), 29.0), (date(2026, 12, 23), 30.0)], [(date(2026, 5, 4), 2.0)])

    monkeypatch.setattr(market_data, "_fetch_yahoo_history", history)
    monkeypatch.setattr(market_data, "_fetch_yahoo_price", lambda *a: None)
    monkeypatch.setattr(market_data, "_fetch_bcb_series_last", lambda *a: [])
    monkeypatch.setattr(market_data, "_fetch_bcb_series_dated", lambda *a: [])
    db.add(Asset(ticker="WEGE3", name="WEG", asset_class="acoes_br", currency="BRL", last_price=1.0, yahoo_symbol="WEGE3.SA"))
    db.commit()
    market_data.refresh_market_data(db)
    assert len(asked) == len(set(asked))  # portfolio assets are not downloaded again
    assert db.query(HistoricalPrice).filter_by(symbol="PETR4.SA").count() == 1
    assert (screener(db, "PETR4").price, screener(db, "PETR4").price_from_catalog) == (30.0, False)


def test_reverse_dcf_uses_the_screener_price_and_earnings(db, monkeypatch):
    statement(db, "WEGE3", free_cash_flow=6.0)
    seen = []
    original = openbb_terminal_extras.build_fundamental_pro_diagnostics
    monkeypatch.setattr(
        openbb_terminal_extras, "build_fundamental_pro_diagnostics",
        lambda *a, **k: seen.append((k["current_price"], k["eps"])) or original(*a, **k),
    )
    fetch_financial_statements("WEGE3.SA", db=db)
    openbb_bridge._TTL_CACHE.clear()
    close(db, "WEGE3.SA", 30.0)
    fetch_financial_statements("WEGE3.SA", db=db)
    assert seen == [(None, None), (30.0, 1.5)]


def test_fundamentals_endpoint_matches_the_screener(db):
    statement(db, "WEGE3")
    close(db, "WEGE3.SA", 30.0)
    app.dependency_overrides[get_db] = lambda: db
    try:
        body = TestClient(app).get("/api/openbb/fundamentals", params={"symbol": "WEGE3.SA"}).json()
    finally:
        app.dependency_overrides.clear()
    assert tuple(body[f] for f in FIELDS) == figures(screener(db, "WEGE3"))
