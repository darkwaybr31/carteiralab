"""Portfolio x market: reports of every company, prices of B3 and of the US, filters and what the user follows."""

from datetime import date, datetime, timedelta, timezone
import json

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.market_db import ListedAsset, MarketSession, forget_registry, prepare_market_db
from app.models import Asset, CvmFiiCache, CvmStatementCache, TerminalWatchlistItem, Transaction
from app.services import cvm_data, http, market_catalog as catalog, market_screener as market
from app.services.cvm_announcements import list_announcements
from app.services.openbb_terminal_extras import fetch_earnings_analysis
from tests.test_market_catalog import paper, zipped

DAY = date(2026, 12, 23)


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


def listed(ticker, kind="acao", exchange="B3", price=10.0, change=1.0, liquidity=5e6, cnpj=None, day=DAY, ex=False, name=None):
    b3 = exchange == "B3"
    return ListedAsset(
        symbol=f"{ticker}.SA" if b3 else ticker, ticker=ticker, name=name or ticker, search=f"{ticker} {name or ''}".lower(), kind=kind,
        exchange=exchange, currency="BRL" if b3 else "USD", hidden=False, liquidity=liquidity if b3 else 0.0, price=price,
        change_pct=change, price_date=day, cnpj=cnpj, last_seen=day, ex_rights=ex,
    )


def statement(ticker, profit=1.0, equity=5.0, shares=1e9, **extra):
    return CvmStatementCache(ticker=ticker, cnpj="1", company_name=ticker, fiscal_year=2025, revenue=10.0, net_income=profit,
                             equity_parent=equity, shares=shares, dividends_paid=0.5, **extra)


@pytest.fixture()
def loaded(db):
    with MarketSession() as m:
        m.add_all([
            listed("AAAA3", price=10.0, change=5.0, liquidity=9e6, cnpj="11111111000111", name="Alfa"),  # P/L 10, P/VP 2, DY 5%
            listed("BBBB3", price=20.0, change=-3.0, liquidity=2e6),  # loss
            listed("CCCC3", price=5.0, change=-9.0, liquidity=8e6, ex=True),
            listed("DDDD11", kind="unit", price=30.0, change=None, liquidity=1e6),
            listed("EEEE3", price=1.0, change=50.0, liquidity=1e3),
            listed("FFFF11", kind="fii", price=90.0, change=0.5, liquidity=3e6),
            listed("GGGG11", kind="fiagro", price=8.0, change=None, day=DAY - timedelta(days=9)),
            listed("AAPL", exchange="NASDAQ", price=None, change=None),
        ])
        m.commit()
    forget_registry()
    db.add_all([
        statement("AAAA3"), statement("BBBB3", profit=-1.0), statement("DDDD11"),
        CvmFiiCache(ticker="FFFF11", cnpj="2", fund_name="F", reference_date="2026-11-01", vpa=100.0, dividend_yield_mensal_pct=0.9),
        Asset(ticker="AAAA3", name="Alfa", asset_class="acoes_br", currency="BRL", sector="Geral", target_score=5, last_price=10.0),
        TerminalWatchlistItem(group_name="Principal", symbol="FFFF11.SA", label="F"),
    ])
    db.flush()
    db.add(Transaction(asset_id=db.query(Asset).one().id, tx_type="buy", trade_date=date(2026, 1, 5), quantity=10, unit_price=8.0, fees=0, fx_rate=1))
    db.commit()


def tickers(page):
    return [r.ticker for r in page.rows]


def test_indicators_come_from_the_reports_and_the_price_of_b3(db, loaded):
    row = market.market_row(db, "AAAA3")
    assert (row.pe_ratio, row.pb_ratio, row.dividend_yield_pct, row.roe_pct) == (10.0, 2.0, 5.0, 20.0)
    assert row.fundamentals_source == "CVM 2025" and row.weight_pct == 100.0 and not row.followed
    fund = market.market_row(db, "FFFF11.SA")
    assert (fund.pb_ratio, fund.dividend_yield_pct, fund.followed, fund.weight_pct) == (0.9, 10.8, True, None)
    assert market.market_row(db, "EEEE3").fundamentals_source is None  # nothing is estimated


def test_unit_without_known_composition_has_no_multiples(db, loaded):
    assert market.market_row(db, "DDDD11").pe_ratio is None


def test_filters_sorting_and_pages(db, loaded):
    assert tickers(market.explore(db)) == ["AAAA3", "CCCC3", "GGGG11", "FFFF11", "BBBB3", "DDDD11", "EEEE3"]
    assert tickers(market.explore(db, kind="fii")) == ["GGGG11", "FFFF11"] and tickers(market.explore(db, market="us")) == ["AAPL"]
    assert tickers(market.explore(db, q="alfa")) == ["AAAA3"]
    # A loss is not a low multiple
    assert tickers(market.explore(db, maximum={"pe_ratio": 50})) == ["AAAA3"]
    assert tickers(market.explore(db, kind="acao", sort="pe_ratio"))[0] == "AAAA3"
    assert tickers(market.explore(db, minimum={"dividend_yield_pct": 6})) == ["FFFF11"]
    page = market.explore(db, page=2, size=3)
    assert tickers(page) == ["FFFF11", "BBBB3", "DDDD11"] and (page.total, page.with_indicators) == (7, 3)
    assert tickers(market.explore(db, sort="change_pct"))[:2] == ["EEEE3", "AAAA3"]
    assert tickers(market.explore(db, sort="change_pct", descending=False))[0] == "CCCC3"


def test_relation_with_the_portfolio(db, loaded):
    assert tickers(market.explore(db, relation="held")) == ["AAAA3"]
    assert tickers(market.explore(db, relation="followed")) == ["FFFF11"]
    assert "AAAA3" not in tickers(market.explore(db, relation="outside")) and "FFFF11" in tickers(market.explore(db, relation="outside"))


def test_same_code_in_another_market_is_another_asset(db, loaded):
    with MarketSession() as m:
        m.add(listed("BTC", kind="etf", exchange="NYSE Arca", price=22.0))
        m.commit()
    coin = Asset(ticker="BTC", name="Bitcoin", asset_class="cripto", currency="USD", sector="Cripto", target_score=5, last_price=48000.0)
    db.add(coin)
    db.flush()
    db.add(Transaction(asset_id=coin.id, tx_type="buy", trade_date=date(2026, 1, 5), quantity=1, unit_price=40000.0, fees=0, fx_rate=5))
    db.commit()
    assert market.market_row(db, "BTC").weight_pct is None
    assert [r.ticker for r in market.overview(db).held] == ["AAAA3"]


def test_overview_leaves_out_illiquid_and_ex_dividend(db, loaded):
    out = market.overview(db)
    assert [r.ticker for r in out.gainers] == ["AAAA3"] and [r.ticker for r in out.losers] == ["BBBB3"]
    assert (out.up, out.down, out.price_date) == (1, 1, DAY)
    assert [r.ticker for r in out.held] == ["AAAA3"] and [r.ticker for r in out.followed] == ["FFFF11"]


def test_follow_and_unfollow(client, db, loaded):
    assert client.put("/api/market/follow/BBBB3").json()["followed"] is True
    client.put("/api/market/follow/BBBB3")
    assert db.query(TerminalWatchlistItem).filter_by(symbol="BBBB3.SA").count() == 1
    assert client.get("/api/market/rows/BBBB3").json()["followed"] is True
    assert client.delete("/api/market/follow/BBBB3.SA").status_code == 204
    assert client.get("/api/market/rows/BBBB3").json()["followed"] is False
    assert client.put("/api/market/follow/NADA3").status_code == 404


def test_api_filters(client, loaded):
    body = client.get("/api/market/explore?max_pe=15&min_roe=10&sort=roe_pct").json()
    assert [r["ticker"] for r in body["rows"]] == ["AAAA3"] and "search" not in body["rows"][0]
    assert client.get("/api/market/explore?sort=search").status_code == 422
    assert client.get("/api/market/overview").json()["up"] == 1


def test_table_follows_new_reports(db, loaded):
    assert market.market_row(db, "EEEE3").pe_ratio is None
    db.add(statement("EEEE3"))
    db.commit()
    assert market.market_row(db, "EEEE3").pe_ratio == 1.0


# ---- reports of every company ----


def test_companies_and_funds_of_the_catalogue_enter_the_maps(db, loaded):
    assert cvm_data.company_map()["AAAA3"] == {"cnpj": "11111111000111", "name": "Alfa"}
    assert "BBBB3" not in cvm_data.company_map()  # without CNPJ there is no report to look for
    assert "WEGE3" in cvm_data.company_map() and "AAAA3" not in cvm_data.fund_map()
    assert fetch_earnings_analysis("AAAA3.SA", db=db).needs_cvm_sync is True
    assert list_announcements(db, ticker="AAAA3").total == 0


@pytest.mark.parametrize("reported, assets, expected", [
    (66_068_058, 1.33, 66_068_058),  # Tegma: units
    (4_539_007, 476.0, 4_539_007_000),  # Vale: thousands
    (31_821, 0.0327, 31_821_000),  # Recrusul: thousands
    (56_058_315, 63.3, 56_058_315),  # Banco da Amazônia: units, although a bank has many assets
    (5_730_834_040, 2400.0, 5_730_834_040),
    (4_000_000, None, 4_000_000_000), (None, 1.0, None),
])
def test_share_count_in_thousands(reported, assets, expected):
    assert cvm_data.real_shares(reported, assets) == expected


def test_company_with_only_individual_statements():
    head = "CNPJ_CIA;DT_REFER;DENOM_CIA;ESCALA_MOEDA;ORDEM_EXERC;DT_INI_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA"

    def lines(cnpj, revenue):
        return f"{cnpj};2025-12-31;X;MIL;ÚLTIMO;2025-01-01;2025-12-31;3.01;Receita;{revenue}"

    import io
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("dfp_cia_aberta_DRE_con_2025.csv", f"{head}\n{lines('1', 5_000_000)}".encode("latin-1"))
        zf.writestr("dfp_cia_aberta_DRE_ind_2025.csv", f"{head}\n{lines('1', 1_000_000)}\n{lines('2', 7_000_000)}".encode("latin-1"))
    rows = cvm_data.parse_cvm_dfp_zip_bytes(buffer.getvalue(), {"1": ["AAAA3"], "2": ["BBBB3"]})
    assert {r["ticker"]: r["revenue"] for r in rows} == {"AAAA3": 5.0, "BBBB3": 7.0}


# ---- prices ----


def serve(monkeypatch, answer):
    client = httpx.Client(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(http, "shared_client", lambda: client)


def test_change_of_the_session_and_ex_marks(monkeypatch):
    days = {
        "D23122026": [paper("AAAA3", "A", "ON      NM", price=11), paper("BBBB3", "B", "ON  EJ  NM", price=9), paper("CCCC3", "C", "ON  EB  NM", price=5),
                      paper("DDDD3", "D", "ON  ED  NM", price=10)],
        "D22122026": [paper("AAAA3", "A", "ON      NM", price=10), paper("BBBB3", "B", "ON      NM", price=10), paper("CCCC3", "C", "ON      NM", price=10),
                      paper("DDDD3", "D", "ON  ED  NM", price=8), paper("EEEE3", "E", "ON", price=8)],
    }
    asked = []

    def answer(request):
        asked.append(str(request.url))
        for name, papers in days.items():
            if name in str(request.url):
                return httpx.Response(200, content=zipped("C.TXT", "\n".join(papers)))
        return httpx.Response(404)

    serve(monkeypatch, answer)
    with MarketSession() as m:
        m.add_all([listed(t, change=7.0) for t in ("AAAA3", "BBBB3", "CCCC3", "DDDD3", "EEEE3")])
        m.commit()
    catalog.sync_b3_prices(http.HttpSession({}, 5.0, True), date(2026, 12, 27))
    with MarketSession() as m:
        rows = {r.ticker: (r.price, r.change_pct, r.ex_rights) for r in m.query(ListedAsset)}
    assert rows["AAAA3"] == (11.0, 10.0, False) and rows["BBBB3"] == (9.0, -10.0, True)
    assert rows["CCCC3"] == (5.0, None, True)  # bonus shares: half the price is not a fall
    assert rows["DDDD3"] == (10.0, 25.0, False)  # the mark is of another day
    assert rows["EEEE3"][1] is None  # did not trade
    assert len(asked) == 4  # 25/12, 24/12, 23/12 and 22/12; no weekend


def test_us_prices_in_batches_and_only_when_old(monkeypatch):
    asked = []

    def answer(request):
        symbols = request.url.params["symbols"].split(",")
        asked.append(len(symbols))
        moment = int(datetime(2026, 12, 24, 18, tzinfo=timezone.utc).timestamp())
        result = [{"symbol": s, "response": [{"meta": {"regularMarketPrice": 110.0, "chartPreviousClose": 100.0, "regularMarketTime": moment}}]} for s in symbols if s != "X3"]
        return httpx.Response(200, content=json.dumps({"spark": {"result": result}}))

    serve(monkeypatch, answer)
    with MarketSession() as m:
        m.add_all([listed(f"X{i}", exchange="NYSE", price=None, change=None) for i in range(25)] + [listed("AAAA3")])
        m.commit()
    symbols = [f"X{i}" for i in range(25)] + ["AAAA3.SA"]
    assert catalog.refresh_us_quotes(symbols) == 24 and asked == [20, 5]
    with MarketSession() as m:
        row = m.get(ListedAsset, "X1")
        assert (row.price, row.change_pct, row.price_date) == (110.0, 10.0, date(2026, 12, 24)) and m.get(ListedAsset, "X3").price is None
    assert catalog.refresh_us_quotes(["X1", "X2"]) == 0 and len(asked) == 2
    # The weekly list of the US has no prices, and must not erase them
    text = "Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares\nX1|X One - Common Stock|Q|N|N|100|N|N\n"
    catalog.save_us(catalog.parse_us_listing(text, DAY))
    with MarketSession() as m:
        assert m.get(ListedAsset, "X1").price == 110.0


def test_another_version_of_the_file_is_replaced():
    from sqlalchemy import text

    from app.market_db import SCHEMA, market_engine

    with MarketSession() as m:
        m.add(listed("AAAA3"))
        m.commit()
    prepare_market_db()
    with MarketSession() as m:
        assert m.query(ListedAsset).count() == 1
    with market_engine.begin() as conn:
        conn.execute(text("PRAGMA user_version = 1"))
    prepare_market_db()
    with MarketSession() as m:
        assert m.query(ListedAsset).count() == 0
    with market_engine.begin() as conn:
        assert conn.execute(text("PRAGMA user_version")).scalar() == SCHEMA
