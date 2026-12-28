"""Catalogue of everything listed on B3 and in the US: types, names, search and download."""

from datetime import date
import io
import zipfile

from fastapi.testclient import TestClient
import httpx
import pytest

from app.main import app
from app.market_db import ListedAsset, MarketSession, b3_asset_class, b3_kind
from app.models import Asset
from app.services import http, market_catalog as catalog
from app.services.b3_importer import _infer_b3_asset_class
from app.services.fiscal import fiscal_kind, is_ambiguous_unit
from app.services.market_universe import infer_market_asset_class

TODAY = date(2026, 12, 28)


def zipped(name, text):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr(name, text.encode("latin-1"))
    return buffer.getvalue()


def paper(ticker, name, spec, bdi="02", market="010", isin="BRXXXXACNOR0", volume=1000.0, day="20261223", price=10.0):
    line = f"01{day}{bdi}{ticker:<12}{market}{name:<12}{spec:<10}"
    line = f"{line:<108}{round(price * 100):013d}"
    line = f"{line:<170}{round(volume * 100):018d}"
    return f"{line:<230}{isin:<12}   "


PAPERS = [
    paper("WEGE3", "WEG", "ON      NM", volume=500.0),
    paper("WEGE3", "WEG", "ON      NM", volume=700.0, day="20261222"),
    paper("WEGE3F", "WEG", "ON      NM", bdi="96"),
    paper("WEGEA400", "WEG", "ON      NM", bdi="78", market="070"),
    paper("BBAS3", "BRASIL", "ON      NM", volume=9000.0),
    paper("BSLI3", "BRB BANCO", "ON", volume=1.0),
    paper("BPAC11", "BTGP BANCO", "UNT     N2"),
    paper("HGLG11", "FII HGLG PAX", "CI", bdi="12", isin="BRHGLGCTF004"),
    paper("XPCA11", "FIAGRO XP CA", "CI", bdi="14"),
    paper("BOVA11", "ISHARES BOVA", "CI", bdi="14"),
    paper("OBRA11", "TREND INFRA", "CI", bdi="14"),
    paper("BDIV11", "FIP BTGDV IE", "CI", bdi="14"),
    paper("AAPL34", "APPLE", "DRN", bdi="34"),
    paper("ASAI1", "ASSAI", "DIR ORD NM", bdi="10"),
]
COMPANIES = "CNPJ_Companhia;Nome_Empresarial;Codigo_Negociacao\n84.429.695/0001-11;WEG S.A.;WEGE3\n00.000.000/0001-91;BCO BRASIL S.A.;BBAS3\n"
FUNDS = "CNPJ_Fundo_Classe;Nome_Fundo_Classe;Codigo_ISIN\n11.728.688/0001-47;PÁTRIA LOG FII;BRHGLGCTF004\n"
NASDAQ = """Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares
AAPL|Apple Inc. - Common Stock|Q|N|N|100|N|N
AACIU|Armada Acquisition Corp. III - Units|G|N|N|100|N|N
PFBC|Preferred Bank - Common Stock|Q|N|N|100|N|N
QQQ|Invesco QQQ Trust, Series 1|G|N|N|100|Y|N
ZTEST|Nasdaq Test Issue|G|Y|N|100|N|N
File Creation Time: 1227202620:41|||||||
"""
OTHER = """ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol
BRK.B|Berkshire Hathaway Inc. New Common Stock|N|BRK.B|N|40|N|BRK.B
JPM$C|J P Morgan Chase & Co Depositary Shares, 6.00% Preferred Stock|N|JPMpC|N|100|N|JPM-C
TAK|Takeda Pharmaceutical Company Limited American Depositary Shares (each representing 1/2 of a share)|N|TAK|N|100|N|TAK
SPY|State Street SPDR S&P 500 ETF Trust|P|SPY|Y|100|N|SPY
File Creation Time: 1227202620:41|||||||
"""


@pytest.fixture()
def loaded():
    content = zipped("COTAHIST.TXT", "00HEADER\n" + "\n".join(PAPERS) + "\n99END")
    catalog.save_b3(catalog.b3_rows(
        catalog.parse_cotahist(content),
        catalog.parse_companies(zipped("fca_cia_aberta_valor_mobiliario_2026.csv", COMPANIES)),
        catalog.parse_funds(zipped("inf_mensal_fii_geral_2026.csv", FUNDS)),
    ))
    catalog.save_us(catalog.parse_us_listing(NASDAQ, TODAY) + catalog.parse_us_listing(OTHER, TODAY))


def tickers(text, **kw):
    return [r.ticker for r in catalog.search_listed(text, **kw)]


def test_b3_types_come_from_the_exchange(loaded):
    expected = {"WEGE3": "acao", "BPAC11": "unit", "HGLG11": "fii", "XPCA11": "fiagro", "BOVA11": "etf", "OBRA11": "etf",
                "BDIV11": "fundo", "AAPL34": "bdr", "ASAI1": "outro", "WEGE3F": None, "WEGEA400": None}
    assert {t: b3_kind(t) for t in expected} == expected
    assert b3_asset_class("AAPL34.SA") == "internacional" and b3_asset_class("BPAC11") == "acoes_br"
    assert b3_kind("LFTS11") == "etf"  # bond ETFs are missing from the trading file


def test_names_identity_and_traded_money(loaded):
    with MarketSession() as db:
        weg, fund = db.get(ListedAsset, "WEGE3.SA"), db.get(ListedAsset, "HGLG11.SA")
        assert (weg.name, weg.cnpj, weg.liquidity, weg.price, weg.last_seen) == ("WEG S.A.", "84429695000111", 600.0, 10.0, date(2026, 12, 22))
        assert (fund.name, fund.cnpj) == ("PÁTRIA LOG FII", "11728688000147")


def test_us_names_types_and_symbols(loaded):
    with MarketSession() as db:
        rows = {r.ticker: (r.symbol, r.name, r.kind, r.hidden, r.exchange) for r in db.query(ListedAsset).filter(ListedAsset.currency == "USD")}
    assert rows["AAPL"] == ("AAPL", "Apple Inc.", "acao", False, "NASDAQ")
    assert rows["BRK.B"][:2] == ("BRK-B", "Berkshire Hathaway Inc.")
    assert rows["JPM$C"][0] == "JPM-PC" and rows["JPM$C"][3] and rows["AACIU"][3]
    assert not rows["PFBC"][3] and not rows["TAK"][3]  # "Preferred" and "1/2" that are not preferred stock
    assert rows["SPY"][2:] == ("etf", False, "NYSE Arca")
    assert "ZTEST" not in rows and len(rows) == 8


@pytest.mark.parametrize("name, hidden", [
    ("Dave Inc.  - Warrants", True), ("BrightSpring Health Services, Inc. - Tangible Equity Unit", True),
    ("AllianceBernstein Holding L.P.  Units", True), ("Energy Transfer LP Common Units", False),
    ("Great Elm Group, Inc.  - 7.25% Notes due 2027", True), ("United Airlines Holdings, Inc. - Common Stock", False),
    ("Flaherty & Crumrine Dynamic Preferred and Income Fund Inc. Common Stock", False),
    ("AGNC Investment Corp. - Depositary Shares Each Representing 1/1,000th of a Share", True),
])
def test_us_papers_kept_out_of_the_search(name, hidden):
    text = f"ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol\nX|{name}|N|X|N|100|N|X\n"
    assert catalog.parse_us_listing(text, TODAY)[0]["hidden"] is hidden


def test_search_by_code_name_and_accents(loaded):
    assert tickers("wege") == ["WEGE3"] and tickers("patria log") == ["HGLG11"]
    assert tickers("apple") == ["AAPL34", "AAPL"]  # B3 first
    assert tickers("banco do brasil") == ["BBAS3"] and tickers("banco")[0] == "BBAS3"  # most traded first
    assert tickers("BRK.B") == ["BRK.B"] == tickers("brk-b")
    assert tickers("EMBR3") == [] and tickers("de") == [] and tickers("%") == []
    assert len(tickers("a", limit=2)) == 2


def test_hidden_papers_need_the_full_code(loaded):
    assert tickers("armada") == [] and tickers("AACIU") == ["AACIU"]
    assert catalog.find_listed("ASAI1").kind == "outro" and catalog.find_listed("NADA3") is None


def test_the_type_reaches_the_portfolio_and_the_taxes(loaded):
    assert infer_market_asset_class("AAPL34.SA") == "internacional" and infer_market_asset_class("XPCA11.SA") == "fiis"
    assert infer_market_asset_class("OBRA11.SA") == "acoes_br" and _infer_b3_asset_class("OBRA11") == "acoes_br"
    new_unit = Asset(ticker="BPAC11", asset_class="acoes_br", currency="BRL")
    new_etf = Asset(ticker="OBRA11", asset_class="acoes_br", currency="BRL")
    unknown = Asset(ticker="ZZZZ11", asset_class="acoes_br", currency="BRL")
    assert [fiscal_kind(a) for a in (new_unit, new_etf, unknown)] == ["acao", "etf", "etf"]
    assert [is_ambiguous_unit(a) for a in (new_unit, new_etf, unknown)] == [False, False, True]


def test_without_the_catalogue_nothing_changes():
    assert b3_kind("OBRA11") is None and infer_market_asset_class("OBRA11.SA") == "fiis"
    assert TestClient(app).get("/api/market/search?q=wege").json() == []


def serve(monkeypatch, answers):
    def answer(request):
        for part, content in answers.items():
            if part in str(request.url):
                return httpx.Response(200, content=content) if content is not None else httpx.Response(500)
        return httpx.Response(404)

    client = httpx.Client(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(http, "shared_client", lambda: client)


def test_download_goes_back_to_the_last_files_published(monkeypatch):
    content = zipped("COTAHIST.TXT", "\n".join(PAPERS))
    monkeypatch.setattr(catalog, "SMALLEST_LIST", 3)
    serve(monkeypatch, {"M102026": content, "D23122026": zipped("D.TXT", paper("NOVO3", "NOVATA", "ON")),
                        "nasdaqlisted": NASDAQ.encode(), "otherlisted": OTHER.encode()})
    assert catalog.sync_catalog(date(2026, 12, 28)) == []  # no file of November, of the weekend or of the holidays
    status = catalog.catalog_status()
    assert status.us == 6 and status.failed is None and status.updated_at and catalog._recent()
    assert tickers("novata") == ["NOVO3"] and tickers("wege3") == ["WEGE3"]


def test_a_failure_keeps_what_was_there(loaded, monkeypatch):
    serve(monkeypatch, {"nasdaqlisted": b"<html>error</html>", "COTAHIST": None})
    failed = catalog.sync_catalog(TODAY)
    assert len(failed) == 2 and tickers("wege") == ["WEGE3"] and "AAPL" in tickers("apple")
    status = catalog.catalog_status()
    assert "B3" in status.failed and status.updated_at is None and not catalog._recent()


def test_delisted_us_papers_leave(loaded):
    catalog.save_us(catalog.parse_us_listing(NASDAQ, TODAY))
    assert tickers("berkshire") == [] and tickers("wege") == ["WEGE3"]


def test_api(loaded):
    client = TestClient(app)
    found = client.get("/api/market/search?q=bdiv11").json()
    assert found == [{"symbol": "BDIV11.SA", "ticker": "BDIV11", "name": "FIP BTGDV IE", "kind": "fundo", "exchange": "B3",
                      "currency": "BRL", "asset_class": "fiis"}]
    assert client.get("/api/market/assets/apple").status_code == 404
    assert client.get("/api/market/assets/AAPL").json()["asset_class"] == "internacional"
