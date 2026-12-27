"""Tests for Wave 1 (remaining): CVM Dados Abertos (DFP/FIIs) & B3 CSV/XLSX importer + splits/bonuses."""

import base64
from datetime import date
import io
import zipfile
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.main import app
from app.models import Asset, Transaction
from app.services.cvm_data import (
    B3_CVM_COMPANY_MAP,
    B3_CVM_FII_MAP,
    parse_cvm_dfp_zip_bytes,
    parse_cvm_fii_zip_bytes,
    upsert_cvm_fiis,
    upsert_cvm_statements,
)
from app.services.portfolio import build_portfolio_summary
from app.services.taxes_br import build_tax_report


def _build_synthetic_cvm_dfp_zip() -> bytes:
    buf = io.BytesIO()
    wege_cnpj = "84.429.695/0001-11"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "dfp_cia_aberta_DRE_con_2024.csv",
            "\n".join(
                [
                    "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_INI_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DRE;REAL;MIL;ÚLTIMO;2024-01-01;2024-12-31;3.01;Receita de Venda de Bens e/ou Serviços;38000000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DRE;REAL;MIL;ÚLTIMO;2024-01-01;2024-12-31;3.05;Resultado Antes do Resultado Financeiro e dos Tributos;8200000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DRE;REAL;MIL;ÚLTIMO;2024-01-01;2024-12-31;3.11;Lucro/Prejuízo Consolidado do Período;6100000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DRE;REAL;MIL;PENÚLTIMO;2023-01-01;2023-12-31;3.01;Receita de Venda de Bens e/ou Serviços;32500000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DRE;REAL;MIL;PENÚLTIMO;2023-01-01;2023-12-31;3.11;Lucro/Prejuízo Consolidado do Período;5700000.00;S",
                ]
            ).encode("latin-1"),
        )
        zf.writestr(
            "dfp_cia_aberta_BPA_con_2024.csv",
            "\n".join(
                [
                    "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPA;REAL;MIL;ÚLTIMO;2024-12-31;1;Ativo Total;39500000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPA;REAL;MIL;ÚLTIMO;2024-12-31;1.01.01;Caixa e Equivalentes de Caixa;5200000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPA;REAL;MIL;ÚLTIMO;2024-12-31;1.01.02;Aplicações Financeiras;1300000.00;S",
                ]
            ).encode("latin-1"),
        )
        zf.writestr(
            "dfp_cia_aberta_BPP_con_2024.csv",
            "\n".join(
                [
                    "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPP;REAL;MIL;ÚLTIMO;2024-12-31;2.01.04;Empréstimos e Financiamentos;1500000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPP;REAL;MIL;ÚLTIMO;2024-12-31;2.02.01;Empréstimos e Financiamentos;2000000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - BPP;REAL;MIL;ÚLTIMO;2024-12-31;2.03;Patrimônio Líquido Consolidado;21000000.00;S",
                ]
            ).encode("latin-1"),
        )
        zf.writestr(
            "dfp_cia_aberta_DFC_MI_con_2024.csv",
            "\n".join(
                [
                    "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DFC;REAL;MIL;ÚLTIMO;2024-12-31;6.01;Caixa Líquido Atividades Operacionais;7400000.00;S",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DFC;REAL;MIL;ÚLTIMO;2024-12-31;6.01.01.02;Depreciação e Amortização;800000.00;N",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DFC;REAL;MIL;ÚLTIMO;2024-12-31;6.02.01;Aquisições de Imobilizado;-1900000.00;N",
                    f"{wege_cnpj};2024-12-31;1;WEG S.A.;5410;DF Consolidado - DFC;REAL;MIL;ÚLTIMO;2024-12-31;6.03.05;Dividendos Pagos;-2800000.00;N",
                ]
            ).encode("latin-1"),
        )
    return buf.getvalue()


def _build_synthetic_cvm_fii_zip() -> bytes:
    buf = io.BytesIO()
    hglg_cnpj = "11.728.688/0001-47"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "inf_mensal_fii_geral_2025.csv",
            "\n".join(
                [
                    "CNPJ_Fundo;Data_Referencia;Versao;Nome_Fundo",
                    f"{hglg_cnpj};2025-02-01;1;CSHG LOGISTICA FII OFICIAL CVM",
                ]
            ).encode("latin-1"),
        )
        zf.writestr(
            "inf_mensal_fii_complemento_2025.csv",
            "\n".join(
                [
                    "CNPJ_Fundo;Data_Referencia;Patrimonio_Liquido;Cotas_Emitidas;Valor_Patrimonial_Cotas;Total_Numero_Cotistas;Percentual_Dividend_Yield_Mes",
                    f"{hglg_cnpj};2025-02-01;5500000000.00;33800000;162.72;495000;0.0072",
                ]
            ).encode("latin-1"),
        )
        zf.writestr(
            "inf_mensal_fii_ativo_passivo_2025.csv",
            "\n".join(
                [
                    "CNPJ_Fundo;Data_Referencia;Disponibilidades;Total_Investido;Total_Passivo",
                    f"{hglg_cnpj};2025-02-01;440000000.00;5940000000.00;385000000.00",
                ]
            ).encode("latin-1"),
        )
    return buf.getvalue()


def _build_minimal_b3_xlsx() -> bytes:
    buf = io.BytesIO()
    shared = [
        "Data do Negócio",
        "Tipo de Movimentação",
        "Código de Negociação",
        "Quantidade",
        "Preço",
        "Valor",
        "10/04/2025",
        "Compra",
        "EMBR3F",
        "50",
        "R$ 60,00",
        "R$ 3.000,00",
    ]
    si_xml = "".join(f"<si><t>{s}</t></si>" for s in shared)
    shared_xml = f'<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">{si_xml}</sst>'
    sheet_xml = """<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>
      <c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>6</v></c><c r="B2" t="s"><v>7</v></c><c r="C2" t="s"><v>8</v></c>
      <c r="D2" t="s"><v>9</v></c><c r="E2" t="s"><v>10</v></c><c r="F2" t="s"><v>11</v></c>
    </row>
  </sheetData>
</worksheet>"""
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/sharedStrings.xml", shared_xml.encode("utf-8"))
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml.encode("utf-8"))
    return buf.getvalue()


def _make_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    return Session()


def test_cvm_dfp_and_fii_parsers_integrate_with_terminal_fa_and_screener():
    db_session = _make_db()
    # 1) Parse and persist DFP ZIP for WEGE3
    dfp_zip = _build_synthetic_cvm_dfp_zip()
    parsed_dfp = parse_cvm_dfp_zip_bytes(dfp_zip, {B3_CVM_COMPANY_MAP["WEGE3"]["cnpj"]: ["WEGE3"]})
    assert len(parsed_dfp) == 2
    r2024 = next(r for r in parsed_dfp if r["fiscal_year"] == 2024)
    assert abs(r2024["revenue"] - 38.0) < 0.01
    assert abs(r2024["ebitda"] - 9.0) < 0.01  # EBIT 8.2 + DA 0.8
    assert abs(r2024["cash_and_equiv"] - 6.5) < 0.01  # 5.2 + 1.3
    assert abs(r2024["total_debt"] - 3.5) < 0.01  # 1.5 + 2.0
    assert abs(r2024["net_debt"] - (-3.0)) < 0.01  # 3.5 - 6.5 (net cash!)
    assert abs(r2024["free_cash_flow"] - 5.5) < 0.01  # OCF 7.4 - Capex 1.9
    upsert_cvm_statements(db_session, parsed_dfp)

    # 2) Parse and persist FII Informe Mensal ZIP for HGLG11
    fii_zip = _build_synthetic_cvm_fii_zip()
    parsed_fii = parse_cvm_fii_zip_bytes(fii_zip, {B3_CVM_FII_MAP["HGLG11"]["cnpj"]: ["HGLG11"]})
    assert len(parsed_fii) == 1
    f0 = parsed_fii[0]
    assert abs(f0["vpa"] - 162.72) < 0.01
    assert f0["cotistas"] == 495000
    assert abs(f0["caixa_pct"] - 8.0) < 0.1  # 440M / 5500M
    assert abs(f0["alavancagem_pct"] - 7.0) < 0.1  # 385M / 5500M
    upsert_cvm_fiis(db_session, parsed_fii)

    # 3) Verify FA endpoint prioritizes official CVM SQLite cache and Screener enriches HGLG11
    from app.services.openbb_terminal_extras import fetch_financial_statements
    from app.services.screener import list_screener_items

    fa = fetch_financial_statements("WEGE3.SA", db=db_session)
    assert fa.provider == "cvm_dfp"
    assert fa.data_origin == "live"
    assert len(fa.rows) == 2
    assert fa.rows[-1].year == "2024"
    assert abs(fa.rows[-1].revenue - 38.0) < 0.01
    assert fa.quality_diagnostics is not None

    screener = list_screener_items(db_session)
    hglg = next(i for i in screener if i.ticker == "HGLG11")
    assert hglg.cvm_fii_info is not None
    assert hglg.cvm_fii_info.cotistas == 495000
    assert abs(hglg.vpa - 162.72) < 0.01


def test_b3_csv_and_xlsx_import_dedup_and_corporate_actions_math():
    db_session = _make_db()
    from app.database import get_db

    def _override_db():
        yield db_session

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)

        # 1) Preview CSV Movimentação B3 (fractional WEGE3F, 1:2 split, bonus with attributed cost)
        csv_text = "\n".join(
            [
                "Entrada/Saída;Data;Movimentação;Produto;Instituição;Quantidade;Preço unitário;Valor da Operação",
                "Credito;10/01/2025;Transferência - Liquidação;WEGE3F - WEG S.A.;CORRETORA;100;R$ 40,00;R$ 4.000,00",
                "Credito;01/02/2025;Desdobro;WEGE3 - WEG S.A.;CORRETORA;100;R$ 0,00;R$ 0,00",
                "Credito;15/02/2025;Bonificação em Ativos;WEGE3 - WEG S.A.;CORRETORA;20;R$ 10,00;R$ 200,00",
                "Credito;20/02/2025;Dividendo;WEGE3 - WEG S.A.;CORRETORA;220;R$ 0,50;R$ 110,00",
            ]
        )
        r_prev = client.post(
            "/api/transactions/import-b3/preview",
            json={"filename": "movimentacao_b3.csv", "content_text": csv_text},
        )
        assert r_prev.status_code == 200
        prev = r_prev.json()
        assert prev["detected_format"] == "movimentacao_b3"
        assert prev["valid_rows"] == 4
        assert prev["duplicate_rows"] == 0
        assert prev["new_assets_to_create"] == ["WEGE3"]
        assert [row["tx_type"] for row in prev["rows"]] == ["buy", "split", "bonus", "dividend"]

        # 2) Commit import
        r_commit = client.post(
            "/api/transactions/import-b3/commit",
            json={"rows": prev["rows"], "skip_duplicates": True, "create_missing_assets": True},
        )
        assert r_commit.status_code == 200
        cm = r_commit.json()
        assert cm["assets_created"] == ["WEGE3"]
        assert cm["transactions_created"] == 4

        # 3) Verify portfolio average price math after 1:2 split + 20-share bonus @ R$10:
        # Initial: 100 sh @ R$40 = R$4000 cost
        # After 2x split: 200 sh, cost still R$4000 (avg R$20)
        # After bonus 20 sh @ R$10: 220 sh, cost R$4200 -> avg price = 4200 / 220 = R$19.090909
        summary = build_portfolio_summary(db_session)
        wege = next(h for h in summary.holdings if h.ticker == "WEGE3")
        assert abs(wege.quantity - 220.0) < 1e-4
        assert abs(wege.cost_basis_brl - 4200.0) < 0.05
        assert abs(wege.avg_price_native - (4200.0 / 220.0)) < 0.001
        assert abs(wege.dividends_brl - 110.0) < 0.01

        # 4) Verify tax engine honors split & bonus cost basis on subsequent sale!
        wege_asset = db_session.query(Asset).filter(Asset.ticker == "WEGE3").first()
        db_session.add(
            Transaction(
                asset_id=wege_asset.id,
                tx_type="sell",
                trade_date=date(2025, 3, 15),
                quantity=220.0,
                unit_price=120.0,  # Gross R$26,400 (> R$20k taxable!), cost R$4,200 -> gain R$22,200 -> 15% = R$3,330
                fees=0.0,
                fx_rate=1.0,
            )
        )
        db_session.commit()
        tax = build_tax_report(db_session, year=2025)
        mar_row = next(r for r in tax.monthly_apurations if r.month == "2025-03" and r.regime == "acoes_br")
        assert abs(mar_row.realized_pnl_brl - 22200.0) < 0.5
        assert abs(mar_row.tax_due_brl - 3330.0) < 0.5

        # 5) Re-previewing same CSV must mark all 4 rows as duplicates
        r_prev2 = client.post(
            "/api/transactions/import-b3/preview",
            json={"filename": "movimentacao_b3.csv", "content_text": csv_text},
        )
        assert r_prev2.json()["duplicate_rows"] == 4

        # 6) Verify real XLSX binary parsing + legacy alias EMBR3F -> EMBJ3
        xlsx_b64 = base64.b64encode(_build_minimal_b3_xlsx()).decode("ascii")
        r_xlsx = client.post(
            "/api/transactions/import-b3/preview",
            json={"filename": "negociacao_2025.xlsx", "content_base64": xlsx_b64},
        )
        assert r_xlsx.status_code == 200
        px = r_xlsx.json()
        assert px["detected_format"] == "negociacao_b3"
        assert px["valid_rows"] == 1
        assert px["rows"][0]["ticker"] == "EMBJ3"
        assert px["rows"][0]["quantity"] == 50.0
        assert px["rows"][0]["unit_price"] == 60.0
    finally:
        app.dependency_overrides.pop(get_db, None)
