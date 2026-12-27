"""B3 position statement against the portfolio. The files follow the layout seen in open source readers of the statement."""

import base64
from datetime import date
import io
from xml.sax.saxutils import escape
import zipfile

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Asset, SplitEvent, Transaction
from app.services.b3_reconciliation import reconcile_b3_position, statement_date

DAY = date(2026, 11, 30)  # Monday
FILE = "posicao-2026-11-30-10-20-30.xlsx"
NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
STOCKS = ["Produto", "Instituição", "Conta", "Código de Negociação", "Tipo", "Quantidade", "Quantidade Disponível", "Preço de Fechamento", "Valor Atualizado"]
TREASURY = ["Produto", "Instituição", "Indexador", "Vencimento", "Quantidade", "Valor Aplicado", "Valor bruto", "Valor líquido"]
BONDS = ["Produto", "Instituição", "Emissor", "Código", "Indexador", "Vencimento", "Quantidade", "Valor Atualizado CURVA"]


def xlsx(**sheets):
    """Workbook with the sheets in reverse file order, so that names must come from the index."""
    buffer = io.BytesIO()
    names = list(sheets)
    with zipfile.ZipFile(buffer, "w") as zf:
        entries = "".join(f'<sheet name="{n.replace("_", " ")}" sheetId="{i}" r:id="rId{i}"/>' for i, n in enumerate(names, 1))
        zf.writestr("xl/workbook.xml", f'<workbook xmlns="{NS}" xmlns:r="{REL}"><sheets>{entries}</sheets></workbook>')
        rels = "".join(f'<Relationship Id="rId{i}" Target="worksheets/sheet{len(names) + 1 - i}.xml"/>' for i in range(1, len(names) + 1))
        zf.writestr("xl/_rels/workbook.xml.rels", f"<Relationships>{rels}</Relationships>")
        for i, n in enumerate(names, 1):
            body = ""
            for row in sheets[n]:
                cells = "".join(
                    f"<c><v>{c}</v></c>" if isinstance(c, (int, float)) else f'<c t="inlineStr"><is><t>{escape(c)}</t></is></c>'
                    for c in row
                )
                body += f"<row>{cells}</row>"
            zf.writestr(f"xl/worksheets/sheet{len(names) + 1 - i}.xml", f'<worksheet xmlns="{NS}"><sheetData>{body}</sheetData></worksheet>')
    return buffer.getvalue()


def stock(ticker, quantity, broker="CORRETORA A", value=1000):
    return [f"{ticker} - EMPRESA S.A.", broker, "123", ticker, "ON", quantity, quantity, 10, value]


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, *txs, cls="acoes_br", currency="BRL", name=None, **extra):
    asset = Asset(
        ticker=ticker, name=name or ticker, asset_class=cls, currency=currency, last_price=10.0,
        yahoo_symbol=f"{ticker}.SA", **extra,
    )
    db.add(asset)
    db.flush()
    for kind, day, qty in txs:
        db.add(Transaction(asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=1.0))
    db.commit()
    return asset


OLD = date(2025, 3, 10)


def compare(db, filename=FILE, reference=None, **sheets):
    report = reconcile_b3_position(db, filename, xlsx(**sheets), reference)
    return report, {r.ticker: r for r in report.rows}


# --- Reading the statement -----------------------------------------------------------------------------------


def test_sums_brokers_and_skips_title_and_total(db):
    add(db, "WEGE3", ("buy", OLD, 150))
    report, rows = compare(
        db,
        Acoes=[["Posição em ações"], STOCKS, stock("WEGE3", 100), stock("WEGE3", "50,00", "CORRETORA B"), ["", "", "", "", "", "", "", "", 2000], ["Total", "", "", "", "", 150, "", "", 2000]],
        Resumo=[["Nada aqui"]],
    )
    weg = rows["WEGE3"]
    assert (weg.status, weg.b3_quantity, weg.institutions, weg.b3_value_brl) == ("ok", 150, ["CORRETORA A", "CORRETORA B"], 2000)
    assert (report.reference_date, report.matched, report.differences) == (DAY, 1, 0)
    assert any("Resumo" in w for w in report.warnings)


def test_reads_every_kind_of_sheet_and_text_numbers(db):
    for ticker, cls in (("HGLG11", "fiis"), ("BOVA11", "acoes_br"), ("AAPL34", "internacional")):
        add(db, ticker, ("buy", OLD, 1000), cls=cls)
    _, rows = compare(
        db,
        Fundo_de_Investimento=[STOCKS, stock("HGLG11", "1.000")],
        ETF=[STOCKS, stock("BOVA11", 1000)],
        BDR=[STOCKS, stock("AAPL34", "1.000,00")],
    )
    assert {r.status for r in rows.values()} == {"ok"} and len(rows) == 3


def test_ticker_comes_from_the_product_when_there_is_no_code(db):
    add(db, "WEGE3", ("buy", OLD, 10))
    _, rows = compare(db, Acoes=[["Produto", "Quantidade"], ["WEGE3 - WEG S.A.", 10]])
    assert rows["WEGE3"].status == "ok"


@pytest.mark.parametrize("name, expected", [
    (FILE, DAY), ("posicao-2026-11-30.xlsx", DAY), ("Posição_20261130.xlsx", DAY), ("extrato.xlsx", None), ("posicao-2026-13-40.xlsx", None),
])
def test_date_comes_from_the_file_name(name, expected):
    assert statement_date(name) == expected


def test_unusable_files_are_refused(db):
    for raw in (b"%PDF-1.7", b"a;b", xlsx(Plan1=[["Data", "Movimentação"], ["01/01/2026", "Compra"]])):
        with pytest.raises(ValueError):
            reconcile_b3_position(db, FILE, raw)
    with pytest.raises(ValueError):
        compare(db, reference=date(2099, 1, 1), Acoes=[STOCKS, stock("WEGE3", 1)])


# --- Differences ---------------------------------------------------------------------------------------------


def test_missing_and_extra_quantities_suggest_the_trade(db):
    add(db, "WEGE3", ("buy", OLD, 100))
    add(db, "ITUB4", ("buy", OLD, 100))
    add(db, "BBAS3", ("buy", OLD, 30))
    report, rows = compare(db, Acoes=[STOCKS, stock("WEGE3", 130), stock("ITUB4", 63), stock("PRIO3", 5)])
    assert (rows["WEGE3"].suggested_type, rows["WEGE3"].suggested_quantity, rows["WEGE3"].difference) == ("buy", 30, 30)
    assert (rows["ITUB4"].suggested_type, rows["ITUB4"].suggested_quantity) == ("sell", 37)
    assert (rows["BBAS3"].status, rows["BBAS3"].suggested_type, rows["BBAS3"].suggested_quantity) == ("so_app", "sell", 30)
    assert (rows["PRIO3"].status, rows["PRIO3"].asset_id, rows["PRIO3"].suggested_type) == ("so_b3", None, None)
    assert report.differences == 4 and db.query(Transaction).count() == 3  # nothing is saved


def test_only_trades_up_to_the_statement_date_count(db):
    add(db, "WEGE3", ("buy", OLD, 100), ("buy", date(2026, 12, 10), 50))
    assert compare(db, Acoes=[STOCKS, stock("WEGE3", 100)])[1]["WEGE3"].status == "ok"
    later = compare(db, reference=date(2026, 12, 20), Acoes=[STOCKS, stock("WEGE3", 100)])[1]["WEGE3"]
    assert (later.status, later.app_quantity) == ("quantidade", 150)


def test_recent_trades_are_still_settling(db):
    add(db, "WEGE3", ("buy", OLD, 100), ("buy", date(2026, 11, 27), 40))  # Friday, one business day before
    assert compare(db, Acoes=[STOCKS, stock("WEGE3", 100)])[1]["WEGE3"].status == "em_liquidacao"
    add(db, "ITUB4", ("buy", OLD, 100), ("buy", date(2026, 11, 26), 40))  # settled on the 30th
    assert compare(db, Acoes=[STOCKS, stock("WEGE3", 140), stock("ITUB4", 100)])[1]["ITUB4"].status == "quantidade"


def test_unrecorded_event_explains_the_difference(db):
    add(db, "ITUB4", ("buy", OLD, 155))
    add(db, "MGLU3", ("buy", OLD, 1000))
    db.add_all([
        SplitEvent(symbol="ITUB4.SA", event_date=date(2025, 12, 26), factor=1.03),
        SplitEvent(symbol="MGLU3.SA", event_date=date(2026, 5, 27), factor=0.1),
    ])
    db.commit()
    _, rows = compare(db, Acoes=[STOCKS, stock("ITUB4", 159), stock("MGLU3", 100)])
    itub, mglu = rows["ITUB4"], rows["MGLU3"]
    assert (itub.suggested_type, itub.suggested_quantity, itub.suggested_date) == ("bonus", 4, date(2025, 12, 26))
    assert (mglu.suggested_type, mglu.suggested_quantity) == ("split", 0.1)


def test_exact_ratio_hints_at_a_split(db):
    add(db, "WEGE3", ("buy", OLD, 100))
    assert "desdobramento" in compare(db, Acoes=[STOCKS, stock("WEGE3", 200)])[1]["WEGE3"].note


def test_fraction_and_lent_shares_are_not_differences(db):
    add(db, "ITUB4", ("buy", OLD, 154.5))
    add(db, "WEGE3", ("buy", OLD, 100))
    _, rows = compare(
        db, Acoes=[STOCKS, stock("ITUB4", 154), stock("WEGE3", 40)], Empréstimos=[["Produto", "Quantidade"], ["WEGE3 - WEG S.A.", 60]],
    )
    assert rows["ITUB4"].status == rows["WEGE3"].status == "ok" and "emprestadas" in rows["WEGE3"].note


def test_assets_outside_b3_are_listed_apart(db):
    add(db, "VOO", ("buy", OLD, 2), cls="internacional", currency="USD")
    add(db, "BTC", ("buy", OLD, 0.1), cls="cripto", currency="USD")
    add(db, "WEGE3", ("buy", OLD, 10))
    report, rows = compare(db, Acoes=[STOCKS, stock("WEGE3", 10)])
    assert report.outside_b3 == ["BTC", "VOO"] and set(rows) == {"WEGE3"}


def test_legacy_ticker_and_subscription_receipt(db):
    add(db, "EMBR3", ("buy", OLD, 10))
    _, rows = compare(db, Acoes=[STOCKS, stock("EMBJ3", 10)], Fundo_de_Investimento=[STOCKS, stock("HGLG12", 3)])
    assert rows["EMBR3"].status == "ok" and "subscrição" in rows["HGLG12"].note


# --- Bonds ---------------------------------------------------------------------------------------------------


def bond(db, ticker, name, amount=1000, **extra):
    fields = dict(rf_indexer="PRE", rf_rate=0.0, **extra)  # flat curve: the value is the amount invested
    return add(db, ticker, ("buy", OLD, amount), cls="renda_fixa", name=name, **fields)


def test_bonds_are_compared_by_value(db):
    bond(db, "TESOURO-IPCA-2035", "Tesouro IPCA+ 2035")
    bond(db, "TESOURO-SELIC", "Reserva", rf_maturity_date="2029-03-01")
    bond(db, "CDB-CDB123", "CDB - CDB123 - BANCO A")
    bond(db, "LCA-X", "LCA vencida")
    _, rows = compare(
        db,
        Tesouro_Direto=[
            TREASURY,
            ["Tesouro IPCA+ 2035", "CORRETORA", "IPCA", "15/05/2035", 0.5, "900,00", "1.010,00", "1.000,00"],
            ["Tesouro Selic 2029", "CORRETORA", "SELIC", 47178, 0.1, "-", 1500, 1400],
        ],
        Renda_Fixa=[BONDS, ["CDB - BANCO A", "CORRETORA", "BANCO A", "CDB123", "DI", "01/01/2028", 1, 1005], ["CDB - BANCO B", "CORRETORA", "BANCO B", "CDB999", "DI", "01/01/2028", 1, 500]],
    )
    assert rows["TESOURO-IPCA-2035"].status == "ok" and rows["TESOURO-IPCA-2035"].b3_value_brl == 1010
    selic = rows["TESOURO-SELIC"]  # found by its maturity
    assert (selic.status, selic.app_value_brl, selic.b3_value_brl, selic.suggested_type) == ("valor", 1000, 1500, None)
    assert rows["CDB-CDB123"].status == "ok"
    assert (rows["CDB-CDB999"].status, rows["LCA-X"].status) == ("so_b3", "so_app")


# --- API -----------------------------------------------------------------------------------------------------


def test_api_compares_and_explains_errors(db):
    add(db, "WEGE3", ("buy", OLD, 10))
    app.dependency_overrides[get_db] = lambda: db
    try:
        client = TestClient(app)

        def post(raw, **extra):
            body = {"filename": FILE, "content_base64": base64.b64encode(raw).decode(), **extra}
            return client.post("/api/transactions/reconcile-b3", json=body)

        good = post(xlsx(Acoes=[STOCKS, stock("WEGE3", 10)]))
        assert good.status_code == 200 and good.json()["rows"][0]["status"] == "ok"
        assert post(b"%PDF").status_code == 422 and "PDF" in post(b"%PDF").json()["detail"]
        assert post(b"PK garbage").status_code == 422
        undated = post(xlsx(Acoes=[STOCKS, stock("WEGE3", 10)]), filename="extrato.xlsx").json()
        assert undated["reference_date"] == date.today().isoformat() and undated["warnings"]
    finally:
        app.dependency_overrides.pop(get_db, None)
