"""Regression tests for B3 imports that used to corrupt positions silently."""

import base64
from datetime import date, timedelta
import io
import zipfile

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.services.b3_importer import _map_b3_movement_to_tx_type, _parse_br_number

MOV = "Entrada/Saída;Data;Movimentação;Produto;Instituição;Quantidade;Preço unitário;Valor da Operação"
NEG = "Data do Negócio;Tipo de Movimentação;Mercado;Código de Negociação;Quantidade;Preço;Valor"


@pytest.fixture()
def client():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False)

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def mov(day, kind, qty, price="R$ 10,00", direction="Credito", product="WEGE3 - WEG S.A."):
    return f"{direction};{day};{kind};{product};CORRETORA;{qty};{price};"


def neg(day, side, qty, price="R$ 10,00", code="WEGE3"):
    return f"{day};{side};Mercado à Vista;{code};{qty};{price};"


def preview(client, header, *lines):
    res = client.post(
        "/api/transactions/import-b3/preview", json={"filename": "x.csv", "content_text": "\n".join([header, *lines])}
    )
    assert res.status_code == 200, res.text
    return res.json()


def commit(client, rows, **options):
    return client.post("/api/transactions/import-b3/commit", json={"rows": rows, **options})


def import_all(client, header, *lines):
    """What the UI does by default: skip duplicates and rows that need review."""
    rows = [r for r in preview(client, header, *lines)["rows"] if not r["is_duplicate"] and not r["needs_review"]]
    res = commit(client, rows)
    assert res.status_code == 200, res.text
    return res.json()


def held(client, ticker="WEGE3"):
    holdings = client.get("/api/portfolio/summary").json()["holdings"]
    return next((h["quantity"] for h in holdings if h["ticker"] == ticker), 0.0)


@pytest.mark.parametrize(
    ("bought", "kind", "reported", "expected"),
    [
        (100, "Desdobro", 100, 200),
        (10, "Desdobro", 10, 20),
        (50, "Desdobro", 200, 250),
        (1000, "Grupamento", 100, 100),
        (105, "Grupamento", 10, 10),  # the 0.5 leftover share is auctioned
    ],
)
def test_b3_split_factor_comes_from_position(client, bought, kind, reported, expected):
    lines = [mov("10/01/2025", "Compra", bought), mov("10/02/2025", kind, reported)]
    split = next(r for r in preview(client, MOV, *lines)["rows"] if r["tx_type"] == "split")
    assert not split["needs_review"]
    assert f"{bought} → {expected} ações" in split["notes"]
    import_all(client, MOV, *lines)
    assert held(client) == pytest.approx(expected, abs=1e-6)
    assert import_all(client, MOV, *lines)["transactions_created"] == 0
    assert held(client) == pytest.approx(expected, abs=1e-6)


def test_b3_split_uses_position_already_stored(client):
    import_all(client, NEG, neg("10/01/2025", "Compra", 100), neg("20/01/2025", "Venda", 40))
    import_all(client, MOV, mov("10/02/2025", "Desdobro", 60))
    assert held(client) == 120


def test_b3_split_without_known_position_requires_factor(client):
    row = preview(client, MOV, mov("10/02/2025", "Desdobro", 100))["rows"][0]
    assert row["needs_review"] and row["quantity"] == 1.0
    assert commit(client, [row]).status_code == 422
    assert commit(client, [{**row, "needs_review": False}]).status_code == 422  # factor still missing
    assert commit(client, [{**row, "needs_review": False, "quantity": 2}]).status_code == 200


def test_b3_unusual_split_factor_requires_review(client):
    lines = [mov("10/01/2025", "Compra", 100), mov("10/02/2025", "Desdobro", 2)]
    split = preview(client, MOV, *lines)["rows"][1]
    assert split["needs_review"] and "incomum" in split["warning"]


def test_duplicate_split_never_exposes_share_count_as_factor(client):
    lines = [mov("10/01/2025", "Compra", 100), mov("10/02/2025", "Desdobro", 100)]
    import_all(client, MOV, *lines)
    rows = preview(client, MOV, *lines)["rows"]
    assert all(r["is_duplicate"] for r in rows)
    assert commit(client, rows, skip_duplicates=True).json()["transactions_created"] == 0
    assert commit(client, rows, skip_duplicates=False).status_code == 422
    assert held(client) == 200


# Friday 10/01/2025 settles on Tuesday 14/01; 28/02/2025 settles after Carnival, on 06/03.
@pytest.mark.parametrize(("traded", "settled"), [("10/01/2025", "14/01/2025"), ("28/02/2025", "06/03/2025")])
@pytest.mark.parametrize("negotiation_first", [True, False])
def test_b3_cross_statement_dedup(client, traded, settled, negotiation_first):
    files = [
        (NEG, neg(traded, "Compra", 60, "R$ 10,00"), neg(traded, "Compra", 40, "R$ 10,05", code="WEGE3F")),
        (MOV, mov(settled, "Transferência - Liquidação", 100, "R$ 10,02")),
    ]
    for header, *lines in files if negotiation_first else reversed(files):
        import_all(client, header, *lines)
    assert held(client) == 100
    for header, *lines in files:
        import_all(client, header, *lines)
    assert held(client) == 100


def test_cross_statement_keeps_consecutive_equal_purchases(client):
    days = [("13/01/2025", "15/01/2025"), ("14/01/2025", "16/01/2025"), ("15/01/2025", "17/01/2025")]
    import_all(client, NEG, *(neg(t, "Compra", 100) for t, _ in days))
    import_all(client, MOV, *(mov(s, "Transferência - Liquidação", 100) for _, s in days))
    assert held(client) == 300


def test_new_settlement_is_imported_when_no_trade_is_near(client):
    import_all(client, NEG, neg("10/01/2025", "Compra", 100))
    import_all(client, MOV, mov("14/03/2025", "Transferência - Liquidação", 100))
    assert held(client) == 200


def test_netted_settlement_asks_for_review(client):
    import_all(client, NEG, neg("10/01/2025", "Compra", 200), neg("10/01/2025", "Venda", 50))
    row = preview(client, MOV, mov("14/01/2025", "Transferência - Liquidação", 150))["rows"][0]
    assert row["needs_review"] and "10/01/2025" in row["warning"]


def test_b3_identical_orders_are_both_kept(client):
    order = neg("10/01/2025", "Compra", 100)
    rows = preview(client, NEG, order, order)["rows"]
    assert commit(client, rows).json()["transactions_created"] == 2
    assert commit(client, rows).json()["transactions_created"] == 0  # same submit repeated

    three = preview(client, NEG, order, order, order)["rows"]
    assert [r["is_duplicate"] for r in three] == [True, True, False]
    chosen = [three[2]]
    assert commit(client, chosen).json()["transactions_created"] == 1
    assert commit(client, chosen).json()["transactions_created"] == 0
    assert held(client) == 300


@pytest.mark.parametrize(
    ("raw", "dot_is_thousands", "expected"),
    [
        ("1.000", True, 1000),
        ("12.345.678", True, 12345678),
        ("1.234,56", True, 1234.56),
        ("0.500", True, 0.5),
        ("10.50", True, 10.5),
        ("1.000", False, 1.0),
        ("1,234.56", False, 1234.56),
        (1.125, True, 1.125),
    ],
)
def test_b3_thousands(raw, dot_is_thousands, expected):
    assert _parse_br_number(raw, dot_is_thousands) == pytest.approx(expected)


def test_csv_delimiter_defines_decimal_style(client):
    assert preview(client, NEG, neg("10/01/2025", "Compra", "1.000"))["rows"][0]["quantity"] == 1000
    row = preview(client, NEG.replace(";", ","), "10/01/2025,Compra,Vista,WEGE3,10,40.125,401.25")["rows"][0]
    assert row["unit_price"] == 40.125


def _xlsx(sheet: bytes) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("xl/worksheets/sheet1.xml", sheet)
    return buf.getvalue()


def _preview_xlsx(client, raw):
    body = {"filename": "x.xlsx", "content_base64": base64.b64encode(raw).decode()}
    return client.post("/api/transactions/import-b3/preview", json=body)


def test_xlsx_numeric_cells_and_excel_dates(client):
    def text(value):
        return f'<c t="inlineStr"><is><t>{value}</t></is></c>'

    header = "".join(text(h) for h in NEG.split(";"))
    data = f"<c><v>45667</v></c>{text('Compra')}{text('Vista')}{text('WEGE3')}<c><v>1000</v></c><c><v>1.125</v></c>"
    res = _preview_xlsx(
        client, _xlsx(f"<worksheet><sheetData><row>{header}</row><row>{data}</row></sheetData></worksheet>".encode())
    )
    row = res.json()["rows"][0]
    assert (row["trade_date"], row["quantity"], row["unit_price"]) == ("2025-01-10", 1000, 1.125)


ENTITY = '<!DOCTYPE x [<!ENTITY e "expandiu">]><worksheet>&e;</worksheet>'


@pytest.mark.parametrize(
    "raw",
    [
        b"PK lixo",
        _xlsx(b"<worksheet><quebrado"),
        _xlsx(("<!--" + "x" * 500 + "-->" + ENTITY).encode()),
        _xlsx(('<?xml version="1.0" encoding="UTF-16"?>' + ENTITY).encode("utf-16")),
        _xlsx(b'<worksheet><row><c r="ZZZZZZZ1"><v>1</v></c></row></worksheet>'),
    ],
    ids=["zip", "xml", "doctype-tardio", "doctype-utf16", "coluna-gigante"],
)
def test_b3_malformed_and_doctype(client, raw):
    assert _preview_xlsx(client, raw).status_code == 422


@pytest.mark.parametrize(
    ("movement", "direction", "expected"),
    [
        ("COMPRA / VENDA", "Debito", "sell"),
        ("COMPRA / VENDA", "Credito", "buy"),
        ("COMPRA / VENDA", "", None),
        ("Transferência - Liquidação", "Debito", "sell"),
        ("Grupamento", "Debito", None),
        ("Dividendo", "Debito", None),
        ("Venda", "Debito", "sell"),
    ],
)
def test_movement_direction(movement, direction, expected):
    assert _map_b3_movement_to_tx_type(movement, direction)[0] == expected


def test_import_blocks_uncovered_sale_atomically(client):
    lines = [neg("10/01/2025", "Compra", 10), neg("10/02/2025", "Venda", 50)]
    rows = preview(client, NEG, *lines)["rows"]
    assert [r["needs_review"] for r in rows] == [False, True]
    res = commit(client, [{**r, "needs_review": False} for r in rows])
    assert res.status_code == 422 and "Saldo insuficiente" in res.json()["detail"]
    assert client.get("/api/assets").json() == []  # nothing was half-saved
    import_all(client, NEG, *lines)
    assert held(client) == 10


def test_oversell_any_insert(client):
    import_all(client, NEG, neg("10/01/2025", "Compra", 100), neg("10/03/2025", "Venda", 100))
    asset_id = client.get("/api/assets").json()[0]["id"]

    def create(tx_type, day, quantity):
        body = {"asset_id": asset_id, "tx_type": tx_type, "trade_date": day, "quantity": quantity, "unit_price": 10}
        return client.post("/api/transactions", json=body).status_code

    assert create("split", "2025-02-10", 0.1) == 422  # would leave the March sale uncovered
    assert create("split", "2025-02-10", 2) == 201
    assert create("buy", (date.today() + timedelta(days=1)).isoformat(), 10) == 422
    assert create("buy", date.today().isoformat(), 10) == 201
