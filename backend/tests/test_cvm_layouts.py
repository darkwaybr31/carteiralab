"""CVM parsers against the layouts of industrial companies, banks and insurers, with real 2025 figures (R$ thousand)."""

import io
import zipfile

import pytest

from app.schemas import FinancialYearRow
from app.services.cvm_data import B3_CVM_COMPANY_MAP, parse_cvm_dfp_zip_bytes, parse_cvm_fii_zip_bytes
from app.services.fundamental_pro import build_fundamental_pro_diagnostics

CNPJ = "00.000.000/0001-91"
KEY = "00000000000191"


def dfp(**files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for name, accounts in files.items():
            lines = ["CNPJ_CIA;DENOM_CIA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA"]
            lines += [f"{CNPJ};EMPRESA;MIL;ÚLTIMO;2025-12-31;{cd};{ds};{value}" for cd, ds, value in accounts]
            zf.writestr(f"dfp_cia_aberta_{name}_con_2025.csv", "\n".join(lines).encode("latin-1"))
    (row,) = parse_cvm_dfp_zip_bytes(buffer.getvalue(), {KEY: ["X"]})
    return row


def test_cvm_bank_layout():
    row = dfp(
        DRE=[
            ("3.01", "Receitas de Intermediação Financeira", 387118000),
            ("3.05", "Resultado Antes dos Tributos sobre o Lucro", 50250000),
            ("3.07", "Resultado Líquido das Operações Continuadas", 45849000),
            ("3.09", "Lucro/Prejuízo Consolidado do Período", 45849000),
            ("3.99", "Lucro por Ação - (R$ / Ação)", 16),
        ],
        BPA=[("1", "Ativo Total", 3066169000), ("1.01.01", "Caixa", 20000000)],
        BPP=[
            ("2.02.01", "Depósitos", 897937000),
            ("2.03", "Provisões", 38689885),
            ("2.08", "Patrimônio Líquido Consolidado", 215076000),
        ],
        DFC_MI=[("6.01", "Caixa Líquido Atividades Operacionais", 34466000), ("6.02.10", "(Aquisição) de Imobilizado", -1176000)],
    )
    assert (row["net_income"], row["equity"]) == (45.849, 215.076)
    assert [row[k] for k in ("ebitda", "total_debt", "net_debt", "cash_and_equiv", "free_cash_flow")] == [None] * 5


def test_cvm_insurer_layout():
    row = dfp(
        DRE=[
            ("3.01", "Receitas das Atividades Seguradoras/Resseguradoras", 0),
            ("3.05", "Outras Receitas e Despesas Operacionais", 4812035),
            ("3.07", "Resultado Antes do Resultado Financeiro e dos Tributos", 9865768),
            ("3.11", "Resultado Líquido das Operações Continuadas", 1),
            ("3.13", "Lucro/Prejuízo Consolidado do Período", 9017329),
        ],
        BPP=[("2.02.01", "Passivo Exigível a Longo Prazo", 3806319), ("2.03", "Patrimônio Líquido Consolidado", 10384393)],
        DFC_MI=[("6.02", "Caixa Líquido Atividades de Investimento", -5628000)],
    )
    assert (row["ebitda"], row["net_income"], row["equity"]) == (9.866, 9.017, 10.384)
    assert row["total_debt"] is None and row["capex"] is None  # total investing flow is not capex


def test_cvm_capex_sum():
    row = dfp(
        DRE=[("3.01", "Receita de Venda", 50116000)],
        DFC_MI=[
            ("6.01", "Caixa Líquido Atividades Operacionais", 18152000),
            ("6.02.01", "Adições no Imobilizado", -4578826),
            ("6.02.01.01", "Imobilizado em andamento", -1000000),
            ("6.02.02", "Adições de intangível", -82492),
            ("6.02.03", "Adições de ativos biológicos", -7913483),
            ("6.02.04", "Recebimentos por venda de ativo imobilizado e biológico", 122729),
            ("6.02.10", "Aquisição de empresa, inclusive seu imobilizado", -500000),
        ],
    )
    assert row["capex"] == 12.575 and row["free_cash_flow"] == 5.577


def test_caixa_seguridade_uses_its_own_cnpj():
    assert B3_CVM_COMPANY_MAP["CXSE3"]["cnpj"] == "22543331000100"


def test_missing_debt_is_not_scored_as_zero_leverage():
    years = [FinancialYearRow(year=str(y), revenue=10, net_income=1, total_assets=100, equity=10) for y in (2024, 2025)]
    diagnostics = build_fundamental_pro_diagnostics(years, currency="BRL", asset_class="acoes_br", sector="Financeiro")
    f5 = next(c for c in diagnostics.piotroski.criteria if c.code == "F5")
    assert f5.passed is None and f5.detail == "Sem dados"
    assert diagnostics.piotroski.max_score == sum(c.passed is not None for c in diagnostics.piotroski.criteria) < 9


def fii(prefix, *versions):
    buffer = io.BytesIO()
    fund, name = ("CNPJ_Fundo_Classe", "Nome_Fundo_Classe") if prefix else ("CNPJ_Fundo", "Nome_Fundo")
    with zipfile.ZipFile(buffer, "w") as zf:
        def write(kind, header, row):
            lines = [f"{fund};Data_Referencia;Versao;{header}"]
            lines += [f"{CNPJ};2026-11-01;{version};{row(value)}" for version, value in versions]
            zf.writestr(f"inf_mensal_fii_{kind}_2026.csv", "\n".join(lines).encode("latin-1"))
        write("geral", name, lambda v: "FUNDO TESTE")
        write("complemento", "Patrimonio_Liquido;Valor_Patrimonial_Cotas;Percentual_Dividend_Yield_Mes", lambda v: f"1000;{v};0.0")
        write(
            "ativo_passivo",
            "Total_Necessidades_Liquidez;Disponibilidades;Obrigacoes_Aquisicao_Imoveis;Obrigacoes_Securitizacao_Recebiveis;Total_Passivo",
            lambda v: "40;1;50;100;400",
        )
    return parse_cvm_fii_zip_bytes(buffer.getvalue(), {KEY: ["X11"]})


@pytest.mark.parametrize("new_layout", [True, False])
def test_cvm_fii_2026_headers(new_layout):
    (row,) = fii(new_layout, (1, 100.0))
    assert (row["fund_name"], row["vpa"], row["caixa_pct"], row["alavancagem_pct"]) == ("FUNDO TESTE", 100.0, 4.0, 15.0)
    assert row["dividend_yield_mensal_pct"] is None


@pytest.mark.parametrize("versions", [((1, 100.0), (2, 90.0)), ((2, 90.0), (1, 100.0))])
def test_cvm_fii_keeps_the_latest_version(versions):
    assert fii(True, *versions)[0]["vpa"] == 90.0
