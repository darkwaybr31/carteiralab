"""Hand-computed scenarios for the Brazilian tax engine."""

from datetime import date

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.main import app
from app.models import Asset, Transaction
from app.services.b3_importer import _infer_b3_asset_class, preview_b3_import
from app.services.dividends import build_dividends_summary
from app.services.fiscal import (
    fiscal_kind,
    fmt_number,
    fmt_quantity,
    last_business_day_of_next_month,
    rfb_group_code,
)
from app.services.portfolio import build_portfolio_summary
from app.services.taxes_br import build_tax_report, progressive_gcap_tax


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def add(db, ticker, cls, *txs, currency="BRL", name=None):
    """txs: (type, date, quantity, price[, fees[, notes]])"""
    asset = Asset(ticker=ticker, name=name or ticker, asset_class=cls, currency=currency, last_price=10.0)
    db.add(asset)
    db.flush()
    for kind, day, qty, price, *rest in txs:
        db.add(Transaction(
            asset_id=asset.id, tx_type=kind, trade_date=day, quantity=qty, unit_price=price,
            fees=rest[0] if rest else 0.0, notes=rest[1] if len(rest) > 1 else None,
        ))
    db.commit()
    return asset


def rows(report, regime):
    return {r.month: r for r in report.monthly_apurations if r.regime == regime}


def position(report, ticker):
    return next((p for p in report.irpf_positions if p.ticker == ticker), None)


# --- Position on December 31st -------------------------------------------------------------------------------


def test_irpf_position_by_year(db):
    asset = add(
        db, "WEGE3", "acoes_br",
        ("buy", date(2023, 5, 2), 100, 30.0), ("buy", date(2024, 5, 2), 100, 50.0), ("sell", date(2025, 3, 3), 200, 60.0),
    )
    before = build_tax_report(db, 2024)
    row = position(before, "WEGE3")
    assert (row.quantity, row.previous_cost_brl, row.total_cost_brl) == (200, 3000.0, 8000.0)
    assert row.current_value_brl is None and before.position_date == date(2024, 12, 31)

    sold = position(build_tax_report(db, 2025), "WEGE3")
    assert (sold.quantity, sold.previous_cost_brl, sold.total_cost_brl) == (0, 8000.0, 0.0)
    assert "encerrada" in sold.discrimination
    assert position(build_tax_report(db, 2026), "WEGE3") is None

    db.add(Transaction(asset_id=asset.id, tx_type="buy", trade_date=date(2025, 6, 2), quantity=500, unit_price=99.0))
    db.commit()
    db.expire_all()
    after = build_tax_report(db, 2024)
    changed = {k for k, v in before.model_dump().items() if after.model_dump()[k] != v}
    assert changed <= {"harvest_opportunities"}  # suggestions always follow today's position


def test_irpf_position_applies_split_only_after_its_date(db):
    add(db, "WEGE3", "acoes_br", ("buy", date(2024, 5, 2), 100, 30.0), ("split", date(2025, 5, 2), 2, 0.0))
    assert position(build_tax_report(db, 2024), "WEGE3").quantity == 100
    split_year = position(build_tax_report(db, 2025), "WEGE3")
    assert split_year.quantity == 200 and split_year.total_cost_brl == 3000.0


def test_fixed_income_position_keeps_cost_of_the_year(db):
    add(db, "CDB-1", "renda_fixa", ("buy", date(2024, 2, 1), 1000, 1.0), ("buy", date(2025, 2, 3), 500, 1.0))
    assert position(build_tax_report(db, 2024), "CDB-1").total_cost_brl == 1000.0
    later = position(build_tax_report(db, 2025), "CDB-1")
    assert (later.previous_cost_brl, later.total_cost_brl) == (1000.0, 1500.0)


# --- Day trade -----------------------------------------------------------------------------------------------


def test_day_trade_gain_is_taxed_at_20_percent_without_exemption(db):
    day = date(2025, 4, 10)
    add(db, "PETR4", "acoes_br", ("buy", day, 1000, 10.0), ("sell", day, 1000, 20.0))
    report = build_tax_report(db, 2025)
    row = rows(report, "day_trade")["2025-04"]
    assert (row.realized_pnl_brl, row.tax_due_brl, row.exempt) == (10000.0, 2000.0, False)
    assert rows(report, "acoes_br") == {}


def test_day_trade_with_inventory(db):
    day = date(2025, 4, 10)
    add(db, "PETR4", "acoes_br", ("buy", date(2024, 1, 10), 1000, 10.0), ("buy", day, 1000, 21.0), ("sell", day, 1000, 20.0))
    report = build_tax_report(db, 2025)
    assert rows(report, "day_trade")["2025-04"].realized_pnl_brl == -1000.0
    assert rows(report, "acoes_br") == {}
    assert report.loss_carryforward_day_trade_brl == 1000.0 and report.loss_carryforward_acoes_brl == 0.0
    held = position(report, "PETR4")
    assert held.quantity == 1000 and held.total_cost_brl == 10000.0  # average cost untouched


def test_partial_day_trade_splits_fees_and_leaves_the_rest_in_the_position(db):
    day = date(2025, 4, 10)
    add(db, "PETR4", "acoes_br", ("buy", day, 100, 10.0, 10.0), ("sell", day, 40, 12.0, 4.0))
    report = build_tax_report(db, 2025)
    assert rows(report, "day_trade")["2025-04"].realized_pnl_brl == 72.0  # 40*2 - 4 (sale) - 4 (40% of the buy fee)
    assert position(report, "PETR4").total_cost_brl == 606.0


def test_day_trade_loss_does_not_offset_common_gain(db):
    day = date(2025, 4, 10)
    add(db, "PETR4", "acoes_br", ("buy", day, 100, 50.0), ("sell", day, 100, 40.0))
    add(db, "VALE3", "acoes_br", ("buy", date(2025, 1, 6), 1000, 20.0), ("sell", date(2025, 5, 6), 1000, 30.0))
    row = rows(build_tax_report(db, 2025), "acoes_br")["2025-05"]
    assert (row.loss_offset_brl, row.tax_due_brl) == (0.0, 1500.0)


def test_crypto_same_day_trades_keep_average_cost(db):
    day = date(2025, 4, 10)
    add(db, "BTC", "cripto", ("buy", day, 1, 40000.0), ("sell", day, 1, 50000.0))
    report = build_tax_report(db, 2025)
    assert rows(report, "day_trade") == {} and rows(report, "cripto_br")["2025-04"].tax_due_brl == 1500.0


# --- ETF, BDR, options ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("ticker, cls", [("BOVA11", "acoes_br"), ("AAPL34", "internacional"), ("PETRA300", "acoes_br")])
def test_etf_bdr_no_exemption(db, ticker, cls):
    add(db, ticker, cls, ("buy", date(2025, 1, 6), 100, 100.0), ("sell", date(2025, 3, 6), 100, 150.0))
    report = build_tax_report(db, 2025)
    row = rows(report, "etf_bdr")["2025-03"]
    assert (row.realized_pnl_brl, row.tax_due_brl, row.exempt) == (5000.0, 750.0, False)
    assert report.exterior_tax_due_year_brl == 0.0


def test_etf_sales_do_not_use_the_stock_limit_and_share_the_loss_pool(db):
    add(db, "BOVA11", "acoes_br", ("buy", date(2025, 1, 6), 100, 300.0), ("sell", date(2025, 3, 6), 100, 270.0))
    add(
        db, "VALE3", "acoes_br",
        ("buy", date(2025, 1, 6), 1000, 10.0), ("sell", date(2025, 3, 10), 500, 12.0), ("sell", date(2025, 4, 10), 500, 60.0),
    )
    stocks = rows(build_tax_report(db, 2025), "acoes_br")
    assert stocks["2025-03"].exempt is True and stocks["2025-03"].loss_offset_brl == 0.0
    assert (stocks["2025-04"].loss_offset_brl, stocks["2025-04"].tax_due_brl) == (3000.0, 3300.0)


def test_stock_loss_offsets_etf_gain_in_the_same_month(db):
    add(db, "VALE3", "acoes_br", ("buy", date(2025, 1, 6), 100, 50.0), ("sell", date(2025, 3, 6), 100, 40.0))
    add(db, "BOVA11", "acoes_br", ("buy", date(2025, 1, 6), 100, 100.0), ("sell", date(2025, 3, 6), 100, 130.0))
    report = build_tax_report(db, 2025)
    row = rows(report, "etf_bdr")["2025-03"]
    assert (row.loss_offset_brl, row.tax_due_brl) == (1000.0, 300.0) and report.loss_carryforward_acoes_brl == 0.0


def test_bond_etf_and_ambiguous_unit_raise_warnings(db):
    sale = (("buy", date(2025, 1, 6), 10, 100.0), ("sell", date(2025, 3, 6), 10, 150.0))
    add(db, "IMAB11", "acoes_br", *sale)
    add(db, "ZZZZ11", "acoes_br", *sale)
    report = build_tax_report(db, 2025)
    assert rows(report, "etf_bdr")["2025-03"].realized_pnl_brl == 500.0  # only the unknown ticker
    assert any("IMAB11" in w for w in report.warnings) and any("ZZZZ11" in w for w in report.warnings)


@pytest.mark.parametrize("ticker, cls, currency, name, kind, code", [
    ("WEGE3", "acoes_br", "BRL", None, "acao", "01"),
    ("TAEE11", "acoes_br", "BRL", None, "acao", "01"),
    ("IVVB11", "internacional", "BRL", None, "etf", "06"),
    ("IMAB11", "acoes_br", "BRL", None, "etf_rf", "08"),
    ("AAPL34", "internacional", "BRL", None, "bdr", "04"),
    ("AAPL", "internacional", "USD", None, "exterior", "01"),
    ("HGLG11", "fiis", "BRL", None, "fii", "03"),
    ("LCA-23A", "renda_fixa", "BRL", "LCA - 23A - BANCO", "renda_fixa", "03"),
    ("CDB-1", "renda_fixa", "BRL", "CDB - 1 - BANCO", "renda_fixa", "02"),
    ("BTC", "cripto", "USD", None, "cripto", "01"),
    ("USDT", "cripto", "USD", None, "cripto", "03"),
    ("XRP", "cripto", "USD", None, "cripto", "02"),
])
def test_fiscal_kind_and_rfb_code(ticker, cls, currency, name, kind, code):
    asset = Asset(ticker=ticker, name=name or ticker, asset_class=cls, currency=currency)
    assert fiscal_kind(asset) == kind
    assert rfb_group_code(asset)[1].startswith(code)


# --- Loss cutoff, crypto brackets, foreign regime, DARF ------------------------------------------------------


def test_loss_cutoff_year(db):
    add(
        db, "HGLG11", "fiis",
        ("buy", date(2024, 1, 8), 200, 100.0), ("sell", date(2024, 6, 3), 100, 90.0), ("sell", date(2025, 6, 3), 100, 130.0),
    )
    assert build_tax_report(db, 2024).loss_carryforward_fiis_brl == 1000.0
    later = build_tax_report(db, 2025)
    assert later.loss_carryforward_fiis_brl == 0.0
    assert rows(later, "fiis")["2025-06"].tax_due_brl == 400.0


@pytest.mark.parametrize("gain, tax", [
    (0, 0), (5_000_000, 750_000), (6_000_000, 925_000), (10_000_000, 1_625_000),
    (30_000_000, 5_625_000), (31_000_000, 5_850_000),
])
def test_gcap_brackets(gain, tax):
    assert progressive_gcap_tax(gain) == pytest.approx(tax)


def test_exterior_loss_before_2024_is_not_carried(db):
    add(
        db, "AAPL", "internacional",
        ("buy", date(2022, 1, 10), 200, 100.0), ("sell", date(2023, 6, 1), 100, 50.0), ("sell", date(2024, 6, 3), 100, 120.0),
        currency="USD",
    )
    report = build_tax_report(db, 2024)
    row = next(r for r in report.exterior_annual if r.year == 2024)
    assert (row.loss_offset_brl, row.tax_due_brl) == (0.0, 300.0)
    assert build_tax_report(db, 2023).loss_carryforward_exterior_brl == 0.0


def test_darf_below_ten_reais_is_carried_forward(db):
    add(
        db, "BOVA11", "acoes_br",
        ("buy", date(2025, 1, 6), 3, 100.0), ("sell", date(2025, 12, 3), 1, 140.0),
        ("sell", date(2026, 1, 8), 1, 120.0), ("sell", date(2026, 2, 5), 1, 200.0),
    )
    december = build_tax_report(db, 2025).darf_schedule
    assert [(d.tax_brl, d.payable_brl) for d in december] == [(6.0, 0.0)]
    schedule = build_tax_report(db, 2026).darf_schedule
    assert [(d.month, d.carried_in_brl, d.payable_brl) for d in schedule] == [("2026-01", 6.0, 0.0), ("2026-02", 9.0, 24.0)]


@pytest.mark.parametrize("ym, due", [
    ("2025-01", date(2025, 2, 28)), ("2025-04", date(2025, 5, 30)),
    ("2025-11", date(2025, 12, 30)), ("2025-12", date(2026, 1, 30)), ("2024-02", date(2024, 3, 28)),
])
def test_darf_due_date(ym, due):
    assert last_business_day_of_next_month(ym) == due


# --- JCP and other income ------------------------------------------------------------------------------------


def test_jcp_net_and_withholding(db):
    add(
        db, "ITUB4", "acoes_br",
        ("buy", date(2026, 1, 6), 100, 30.0), ("jcp", date(2026, 3, 2), 100, 1.0, 17.5), ("dividend", date(2026, 3, 2), 100, 0.5),
    )
    report = build_tax_report(db, 2026)
    assert (report.jcp_gross_year_brl, report.jcp_withheld_year_brl) == (100.0, 17.5)
    assert report.exempt_dividends_year_brl == 50.0
    assert build_portfolio_summary(db).total_dividends_brl == 132.5
    assert build_dividends_summary(db).total_received_brl == 132.5


def test_income_warnings(db):
    add(db, "ITUB4", "acoes_br", ("dividend", date(2026, 3, 2), 100, 1.0, 0.0, "JCP semestral"))
    add(db, "PETR3", "acoes_br", ("dividend", date(2026, 3, 2), 1, 30000.0))
    add(db, "PETR4", "acoes_br", ("dividend", date(2026, 3, 9), 1, 30000.0))
    add(db, "AAPL34", "internacional", ("dividend", date(2026, 3, 9), 1, 10.0))
    report = build_tax_report(db, 2026)
    assert report.exempt_dividends_year_brl == 60000.0  # the JCP is not exempt
    assert report.bdr_dividends_year_brl == 10.0 and report.exterior_dividends_year_brl == 0.0
    text = " ".join(report.warnings)
    assert "JCP" in text and "PETR: R$ 60.000,00" in text and "BDRs" in text


HEADER = "Entrada/Saída;Data;Movimentação;Produto;Instituição;Quantidade;Preço unitário;Valor da Operação\n"


def preview(db, *lines):
    return preview_b3_import(db, "mov.csv", (HEADER + "\n".join(lines)).encode()).rows


def test_b3_jcp_uses_net_value_from_statement(db):
    exact, estimated, net_only = sorted(preview(
        db,
        "Credito;02/03/2026;Juros Sobre Capital Próprio;ITUB4 - ITAU;X;100;1,00;82,50",
        "Credito;03/03/2025;Juros Sobre Capital Próprio;ITUB4 - ITAU;X;100;1,00;100,00",
        "Credito;04/03/2025;Juros Sobre Capital Próprio;ITUB4 - ITAU;X;100;-;85,00",
    ), key=lambda r: r.row_index)
    assert (exact.tx_type, exact.fees, exact.total_brl, exact.warning) == ("jcp", 17.5, 82.5, None)
    assert (estimated.fees, estimated.total_brl) == (15.0, 85.0) and "estimado" in estimated.warning
    assert (net_only.unit_price, net_only.fees, net_only.total_brl) == (1.0, 15.0, 85.0)


def test_b3_jcp_recognises_an_older_import_stored_as_dividend(db):
    add(db, "ITUB4", "acoes_br", ("dividend", date(2026, 3, 2), 100, 1.0, 0.0, "JCP (B3)"))
    (row,) = preview(db, "Credito;02/03/2026;Juros Sobre Capital Próprio;ITUB4 - ITAU;X;100;1,00;82,50")
    assert row.is_duplicate is True


def test_b3_classes_and_bond_identity(db):
    assert _infer_b3_asset_class("SPXI11", "SPXI11 - IT NOW S&P500 FUNDO DE INDICE") == "acoes_br"
    bonds = preview(
        db,
        "Credito;03/02/2025;Compra;CDB - CDB123 - BANCO A;X;1;1000,00;1000,00",
        "Credito;03/02/2025;Compra;CDB - CDB456 - BANCO B;X;1;1000,00;1000,00",
        "Credito;03/02/2025;Compra;Tesouro IPCA+ com Juros Semestrais 2035;X;1;4000,00;4000,00",
        "Credito;03/02/2025;Compra;Tesouro IPCA+ com Juros Semestrais 2045;X;1;4000,00;4000,00",
    )
    assert {b.ticker for b in bonds} == {"CDB-CDB123", "CDB-CDB456", "TESOUROIPCAJS2035", "TESOUROIPCAJS2045"}
    assert {b.asset_class for b in bonds} == {"renda_fixa"}


def test_api_records_jcp_and_validates_it():
    with TestClient(app) as client:
        stock = client.post("/api/assets", json={"ticker": "TAXA3", "name": "Taxa", "asset_class": "acoes_br"}).json()
        fii = client.post("/api/assets", json={"ticker": "TAXA11", "name": "Taxa FII", "asset_class": "fiis"}).json()
        withheld = client.get("/api/portfolio/taxes?year=2026").json()["jcp_withheld_year_brl"]  # sample data
        body = {"asset_id": stock["id"], "tx_type": "jcp", "trade_date": "2026-03-02", "quantity": 100, "unit_price": 1, "fees": 17.5}
        created = client.post("/api/transactions", json=body)
        assert created.status_code == 201 and created.json()["total_brl"] == 82.5
        assert client.post("/api/transactions", json={**body, "fees": 101}).status_code == 422
        assert client.post("/api/transactions", json={**body, "asset_id": fii["id"]}).status_code == 422
        assert client.get("/api/portfolio/taxes?year=2026").json()["jcp_withheld_year_brl"] == pytest.approx(withheld + 17.5)
        for asset in (stock, fii):
            client.delete(f"/api/assets/{asset['id']}")


def test_brazilian_number_formatting():
    assert fmt_number(1234567.891) == "1.234.567,89"
    assert [fmt_quantity(v) for v in (1234567.0, 0.00012345, 10.5, 100.0)] == ["1.234.567", "0,00012345", "10,5", "100"]
