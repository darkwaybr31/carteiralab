"""Quarterly reports, last 12 months and documents filed at CVM."""

from datetime import date
import io
import zipfile

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Asset, CvmAnnouncement, CvmQuarterCache, CvmStatementCache, HistoricalPrice, SplitEvent
from app.routers import portfolio
from app.services import cvm_announcements, cvm_data, cvm_quarterly
from app.services.cvm_announcements import list_announcements, parse_ipe_zip_bytes, save_announcements, sync_announcements
from app.services.cvm_quarterly import get_quarter, parse_itr_zip_bytes, save_quarters, sync_quarterly
from app.services.screener import list_screener_items

WEG = cvm_data.B3_CVM_COMPANY_MAP["WEGE3"]["cnpj"]
PETR = cvm_data.B3_CVM_COMPANY_MAP["PETR4"]["cnpj"]


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def make_zip(files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for name, lines in files.items():
            zf.writestr(name, "\n".join(lines).encode("latin-1"))
    return buffer.getvalue()


def itr(ref="2026-09-30", quarter="2026-07-01", bank=False, parent=None, start="01-01"):
    """R$ thousand. Year to date: revenue 900 now, 800 before; profit 90 and 80; quarter: 320 and 300, 32 and 25."""
    year, before = int(ref[:4]), int(ref[:4]) - 1
    head = "CNPJ_CIA;DT_REFER;DENOM_CIA;ESCALA_MOEDA;ORDEM_EXERC;DT_INI_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA"

    def row(order, first, code, name, value):
        end = ref if order == "ÚLTIMO" else f"{before}{ref[4:]}"
        return f"{WEG};{ref};WEG;MIL;{order};{first};{end};{code};{name};{value * 1_000_000}"

    top = "Receitas da Intermediação Financeira" if bank else "Receita de Venda"
    dre = [head]
    for order, y, ytd, tri in (("ÚLTIMO", year, (900, 90), (320, 32)), ("PENÚLTIMO", before, (800, 80), (300, 25))):
        for first, (revenue, profit) in ((f"{y}-{start}", ytd), (f"{y}{quarter[4:]}", tri)):
            dre += [row(order, first, "3.01", top, revenue), row(order, first, "3.11", "Lucro/Prejuízo Consolidado do Período", profit)]
            dre.append(row(order, first, "3.05", "Resultado Antes do Resultado Financeiro e dos Tributos", profit * 2))
            if parent is not None:
                dre.append(row(order, first, "3.11.01", "Atribuído a Sócios da Empresa Controladora", parent))
    dfc = [head] + [
        row(order, f"{y}-{start}", code, name, value)
        for order, y, da, div in (("ÚLTIMO", year, 30, 45), ("PENÚLTIMO", before, 20, 40))
        for code, name, value in (("6.01.01", "Depreciação e amortização", da), ("6.03.01", "Dividendos pagos", -div))
    ]
    bpp = [head, row("ÚLTIMO", "", "2.03", "Patrimônio Líquido Consolidado", 550), row("PENÚLTIMO", "", "2.03", "Patrimônio Líquido Consolidado", 1),
           row("ÚLTIMO", "", "2.02.01", "Empréstimos e Financiamentos", 70)]
    capital = ["CNPJ_CIA;DT_REFER;QT_ACAO_TOTAL_CAP_INTEGR;QT_ACAO_TOTAL_TESOURO", f"{WEG};{ref};10000000000;0"]
    return make_zip({"itr_DRE_con_2026.csv": dre, "itr_DFC_MI_con_2026.csv": dfc, "itr_BPP_con_2026.csv": bpp, "itr_composicao_capital.csv": capital})


def annual(db, year=2025, **values):
    base = dict(revenue=1100.0, ebitda=250.0, net_income=110.0, net_income_parent=None, dividends_paid=60.0, equity_parent=500.0,
                net_debt=50.0, shares=10e9)
    db.add(CvmStatementCache(ticker="WEGE3", cnpj=WEG, company_name="WEG", fiscal_year=year, **{**base, **values}))
    db.commit()


def load(db, content):
    return save_quarters(db, parse_itr_zip_bytes(content, {WEG}), {WEG: ["WEGE3"]})


def test_last_12_months_by_hand(db):
    annual(db)
    assert load(db, itr()) == {"WEGE3"}
    row = db.get(CvmQuarterCache, "WEGE3")
    assert (row.revenue, row.net_income) == (1200.0, 120.0)  # 1100 + 900 - 800; 110 + 90 - 80
    assert row.ebitda == 250 + (180 + 30) - (160 + 20)
    assert row.dividends_paid == 60 + 45 - 40
    assert (row.equity_parent, row.net_debt, row.shares) == (550.0, 70.0, 10e9)  # balance of the quarter, not a sum
    out = get_quarter(db, "WEGE3.SA")
    assert (out.quarter_revenue, out.quarter_revenue_before, out.quarter_net_income, out.quarter_net_income_before) == (320, 300, 32, 25)
    assert get_quarter(db, "AAAA3") is None


def test_first_quarter_has_a_single_period(db):
    annual(db)
    load(db, itr(ref="2026-03-31", quarter="2026-01-01"))
    row = db.get(CvmQuarterCache, "WEGE3")
    assert row.reference_date == date(2026, 3, 31) and row.quarter_revenue == 320  # same first day: the last one wins


@pytest.mark.parametrize("year", [2024, 2026])
def test_needs_the_annual_report_just_before(db, year):
    annual(db, year)
    assert load(db, itr()) == set()


def test_fiscal_year_that_does_not_start_in_january_is_left_out(db):
    annual(db)
    assert load(db, itr(start="04-01")) == set()


def test_bank_has_no_debt_or_ebitda(db):
    annual(db, ebitda=None, net_debt=None)
    load(db, itr(bank=True))
    row = db.get(CvmQuarterCache, "WEGE3")
    assert (row.ebitda, row.net_debt, row.net_income) == (None, None, 120.0)


def test_missing_pieces_do_not_become_numbers(db):
    annual(db, dividends_paid=None, net_income_parent=100.0)
    load(db, itr(parent=0))  # split not filled in
    row = db.get(CvmQuarterCache, "WEGE3")
    assert row.dividends_paid is None and row.net_income_parent is None and row.net_income == 120.0


def weg(db):
    return next(i for i in list_screener_items(db) if i.ticker == "WEGE3")


def test_screener_moves_to_the_last_12_months_and_back_to_the_next_annual_report(db):
    annual(db)
    db.add(HistoricalPrice(symbol="WEGE3.SA", price_date=date(2026, 12, 23), close_price=240.0, source="yahoo"))
    db.commit()
    assert (weg(db).fundamentals_source, weg(db).pe_ratio) == ("CVM 2025", round(2400 / 110, 2))
    load(db, itr())
    item = weg(db)
    assert item.fundamentals_source == "CVM 12 meses até 09/2026"
    assert (item.pe_ratio, item.pb_ratio) == (20.0, round(2400 / 550, 2))
    assert item.roe_pct == round(120 / 550 * 100, 2)
    annual(db, 2026)
    assert weg(db).fundamentals_source == "CVM 2026"


def test_split_counts_from_the_quarter_on(db):
    annual(db)
    load(db, itr())
    db.add(HistoricalPrice(symbol="WEGE3.SA", price_date=date(2026, 12, 23), close_price=120.0, source="yahoo"))
    db.add(SplitEvent(symbol="WEGE3.SA", event_date=date(2026, 5, 4), factor=2.0))  # already in the share count
    db.commit()
    assert weg(db).pe_ratio == 10.0
    db.add(SplitEvent(symbol="WEGE3.SA", event_date=date(2026, 11, 4), factor=2.0))
    db.commit()
    assert weg(db).pe_ratio == 20.0


def test_zero_attributed_profit_uses_the_total(db):
    annual(db, net_income_parent=0.0)  # saved by an earlier version
    db.add(HistoricalPrice(symbol="WEGE3.SA", price_date=date(2026, 12, 23), close_price=110.0, source="yahoo"))
    db.commit()
    assert weg(db).pe_ratio == 10.0


def client_with(answers):
    return httpx.Client(transport=httpx.MockTransport(lambda r: next(resp for part, resp in answers.items() if part in str(r.url))))


def test_sync_uses_last_year_until_the_first_quarter(db):
    annual(db)
    warnings = []
    with client_with({"2027": httpx.Response(404), "2026": httpx.Response(200, content=itr())}) as client:
        assert sync_quarterly(db, client, {WEG: ["WEGE3"]}, date(2027, 2, 1), warnings) == {"WEGE3"}
    with client_with({"2026": httpx.Response(500)}) as client:
        assert sync_quarterly(db, client, {WEG: ["WEGE3"]}, date(2026, 12, 1), warnings) == set()
    assert len(warnings) == 1 and "2026" in warnings[0]


HEAD = "CNPJ_Companhia;Data_Referencia;Categoria;Tipo;Assunto;Data_Entrega;Versao;Link_Download"
DOC = "https://www.rad.cvm.gov.br/ENET/doc?n="


def doc(n, cnpj=WEG, category="Fato Relevante", subject="Assunto", day="2026-12-15", version=1, link=None):
    return f"{cnpj};{day};{category};;{subject};{day};{version};{link or DOC + str(n)}"


def ipe(*rows):
    return make_zip({"ipe_cia_aberta_2026.csv": [HEAD, *rows]})


def test_announcements_filter_versions_and_links():
    items = parse_ipe_zip_bytes(ipe(
        doc(1), doc(2, version=2),  # refiled
        doc(3, category="Relatório Proventos", subject=""), doc(4, category="Relatório Proventos", subject=""),  # both are valid
        doc(5, category="Assembleia"), doc(6, cnpj="1"), doc(7, link="https://evil.example/x"), doc(8, subject="Sem data", day="x"),
    ), {WEG})
    assert [(i["url"][-1], i["category"], i["subject"]) for i in items] == [
        ("2", "fato_relevante", "Assunto"), ("3", "proventos", "Relatório de proventos"), ("4", "proventos", "Relatório de proventos"),
    ]


def test_saving_again_adds_only_what_is_new_and_drops_replaced_versions(db):
    parse = lambda *rows: parse_ipe_zip_bytes(ipe(*rows), {WEG})  # noqa: E731
    db.add(CvmAnnouncement(cnpj=WEG, category="aviso", subject="antigo", delivered_on=date(2025, 5, 5), url=DOC + "old"))
    db.commit()
    assert save_announcements(db, parse(doc(1)), 2026) == 1
    assert save_announcements(db, parse(doc(1), doc(2, subject="Outro")), 2026) == 1
    assert save_announcements(db, parse(doc(3, version=2), doc(2, subject="Outro")), 2026) == 1
    assert {a.url[-3:] for a in db.query(CvmAnnouncement).all()} == {"n=2", "n=3", "old"}


def test_listing_by_asset_portfolio_and_category(db):
    db.add(Asset(ticker="PETR4", name="PETR4", asset_class="acoes_br", currency="BRL"))
    db.commit()
    save_announcements(db, parse_ipe_zip_bytes(ipe(
        doc(1, day="2026-12-01"), doc(2, cnpj=PETR, day="2026-12-10"), doc(3, cnpj=PETR, category="Aviso aos Acionistas", day="2026-12-20"),
    ), {WEG, PETR}), 2026)
    assert [i.delivered_on.day for i in list_announcements(db).items] == [20, 10, 1]
    assert [i.tickers for i in list_announcements(db, only_portfolio=True).items] == [["PETR4"], ["PETR4"]]  # not PETR3
    assert list_announcements(db, ticker="WEGE3.SA").total == 1
    assert list_announcements(db, ticker="ZZZZ3").total == 0
    assert [i.category for i in list_announcements(db, category="aviso").items] == ["aviso"]
    assert list_announcements(db, limit=1).total == 3 and list_announcements(db).latest_on == date(2026, 12, 20)


def test_january_asks_for_both_years(db, monkeypatch):
    asked = []

    def answer(request):
        asked.append(str(request.url)[-8:-4])
        return httpx.Response(404) if "2027" in str(request.url) else httpx.Response(200, content=ipe(doc(1)))

    original = httpx.Client
    monkeypatch.setattr(cvm_announcements.httpx, "Client", lambda **k: original(transport=httpx.MockTransport(answer)))
    assert sync_announcements(db, date(2027, 1, 3)) == 1 and asked == ["2026", "2027"]


def test_api_and_refresh_report_when_cvm_is_down(db, monkeypatch):
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr(portfolio, "refresh_market_data", lambda *a, **k: (0, [], 0))
    try:
        client = TestClient(app)
        assert client.get("/api/cvm/announcements").json() == {"items": [], "total": 0, "latest_on": None}
        assert client.get("/api/cvm/announcements", params={"category": "x"}).status_code == 422
        assert client.get("/api/cvm/quarter/WEGE3").json() is None
        assert client.post("/api/cvm/announcements/sync").status_code == 502  # no network in tests
        assert "comunicados da CVM" in client.post("/api/portfolio/refresh-quotes").json()["failed_sources"]
    finally:
        app.dependency_overrides.clear()


def test_quarterly_module_is_used_by_the_cvm_sync(db, monkeypatch):
    monkeypatch.setattr(cvm_quarterly, "sync_quarterly", lambda *a: {"WEGE3"})
    out = cvm_data.sync_cvm_open_data(db, tickers=["WEGE3"], include_fiis=False)
    assert out.quarterly_saved == 1
