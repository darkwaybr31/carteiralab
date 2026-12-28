"""CVM Dados Abertos official data ingestion & SQLite cache (DFP/ITR Ações BR + Informe Mensal FIIs).

100% keyless, zero third-party parsing dependencies (uses stdlib zipfile + csv + httpx):
- DFP Ações: https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/DFP/DADOS/dfp_cia_aberta_{year}.zip
- FIIs Informe Mensal: https://dados.cvm.gov.br/dados/FII/DOC/INF_MENSAL/DADOS/inf_mensal_fii_{year}.zip
"""

from __future__ import annotations

from collections.abc import Collection, Iterator
import csv
from datetime import date, datetime, timezone
import io
import re
import zipfile
import httpx
from sqlalchemy.orm import Session

from app.market_db import b3_registry
from app.models import Asset, CvmFiiCache, CvmStatementCache
from app.schemas import (
    CvmFiiOfficialOut,
    CvmSyncResponse,
    CvmSyncStatusOut,
    FinancialYearRow,
)
from app.services.market_universe import resolve_ticker_alias

CVM_HEADERS = {
    "User-Agent": "CarteiraLab/1.0 (+https://dados.cvm.gov.br)",
    "Accept": "application/zip, application/octet-stream, */*",
}

CVM_DFP_URL = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC/DFP/DADOS/dfp_cia_aberta_{year}.zip"
CVM_FII_URL = "https://dados.cvm.gov.br/dados/FII/DOC/INF_MENSAL/DADOS/inf_mensal_fii_{year}.zip"

MAX_UNCOMPRESSED_BYTES = 1_500_000_000
USUAL_SHARE_COUNT = 100_000_000

# Curated CNPJ mapping (digits-only) for major B3 equities -> primary ticker
B3_CVM_COMPANY_MAP: dict[str, dict[str, str]] = {
    "WEGE3": {"cnpj": "84429695000111", "name": "WEG S.A."},
    "ITUB4": {"cnpj": "60872504000123", "name": "ITAÚ UNIBANCO HOLDING S.A."},
    "BBAS3": {"cnpj": "00000000000191", "name": "BANCO DO BRASIL S.A."},
    "PETR4": {"cnpj": "33000167000101", "name": "PETRÓLEO BRASILEIRO S.A. - PETROBRAS"},
    "PETR3": {"cnpj": "33000167000101", "name": "PETRÓLEO BRASILEIRO S.A. - PETROBRAS"},
    "VALE3": {"cnpj": "33592510000154", "name": "VALE S.A."},
    "EGIE3": {"cnpj": "02474103000119", "name": "ENGIE BRASIL ENERGIA S.A."},
    "TAEE11": {"cnpj": "07859971000130", "name": "TRANSMISSORA ALIANÇA DE ENERGIA ELÉTRICA S.A."},
    "EMBJ3": {"cnpj": "07689002000189", "name": "EMBRAER S.A."},
    "PRIO3": {"cnpj": "10629105000168", "name": "PRIO S.A."},
    "RENT3": {"cnpj": "16670085000155", "name": "LOCALIZA RENT A CAR S.A."},
    "B3SA3": {"cnpj": "09346601000125", "name": "B3 S.A. - BRASIL, BOLSA, BALCÃO"},
    "ABEV3": {"cnpj": "07526557000100", "name": "AMBEV S.A."},
    "RADL3": {"cnpj": "61585865000151", "name": "RAIA DROGASIL S.A."},
    "SUZB3": {"cnpj": "16404287000155", "name": "SUZANO S.A."},
    "SBSP3": {"cnpj": "43776517000180", "name": "CIA SANEAMENTO BÁSICO ESTADO SÃO PAULO - SABESP"},
    "AXIA3": {"cnpj": "00001180000126", "name": "AXIA ENERGIA (EX-ELETROBRAS)"},
    "EQTL3": {"cnpj": "03220438000173", "name": "EQUATORIAL ENERGIA S.A."},
    "BBSE3": {"cnpj": "17344597000194", "name": "BB SEGURIDADE PARTICIPAÇÕES S.A."},
    "CXSE3": {"cnpj": "22543331000100", "name": "CAIXA SEGURIDADE PARTICIPAÇÕES S.A."},
    "KLBN11": {"cnpj": "89637490000145", "name": "KLABIN S.A."},
    "CPLE6": {"cnpj": "76483817000120", "name": "CIA PARANAENSE DE ENERGIA - COPEL"},
    "VIVT3": {"cnpj": "02558157000162", "name": "TELEFÔNICA BRASIL S.A."},
    "LREN3": {"cnpj": "92754738000162", "name": "LOJAS RENNER S.A."},
    "GGBR4": {"cnpj": "33611500000119", "name": "GERDAU S.A."},
    "BBDC4": {"cnpj": "60746948000112", "name": "BANCO BRADESCO S.A."},
    "SANB11": {"cnpj": "90400888000142", "name": "BANCO SANTANDER (BRASIL) S.A."},
    "RDOR3": {"cnpj": "06047087000139", "name": "REDE D'OR SÃO LUIZ S.A."},
    "TOTS3": {"cnpj": "53113791000122", "name": "TOTVS S.A."},
    "BPAC11": {"cnpj": "30306294000145", "name": "BANCO BTG PACTUAL S.A."},
    "ITSA4": {"cnpj": "61532644000115", "name": "ITAÚSA S.A."},
}

# Curated CNPJ mapping (digits-only) for major B3 FIIs -> ticker
B3_CVM_FII_MAP: dict[str, dict[str, str]] = {
    "HGLG11": {"cnpj": "11728688000147", "name": "CSHG LOGÍSTICA FII"},
    "MXRF11": {"cnpj": "97521225000125", "name": "MAXI RENDA FII"},
    "KNRI11": {"cnpj": "12005956000165", "name": "KINEA RENDA IMOBILIÁRIA FII"},
    "XPML11": {"cnpj": "28757546000100", "name": "XP MALLS FII"},
    "BTLG11": {"cnpj": "11839593000109", "name": "BTG PACTUAL LOGÍSTICA FII"},
    "VISC11": {"cnpj": "17554274000125", "name": "VINCI SHOPPING CENTERS FII"},
    "XPLG11": {"cnpj": "26502794000185", "name": "XP LOG FII"},
    "KNCR11": {"cnpj": "16706958000132", "name": "KINEA RENDIMENTOS IMOBILIÁRIOS FII"},
    "CPTS11": {"cnpj": "18979895000113", "name": "CAPITÂNIA SECURITIES II FII"},
    "HGRE11": {"cnpj": "09072017000129", "name": "CSHG REAL ESTATE FII"},
    "LVBI11": {"cnpj": "30629603000118", "name": "VBI LOGÍSTICO FII"},
    "VILG11": {"cnpj": "24853044000122", "name": "VINCI LOGÍSTICA FII"},
    "BRCO11": {"cnpj": "20748515000181", "name": "BRESCO LOGÍSTICA FII"},
    "ALZR11": {"cnpj": "28737771000185", "name": "ALIANZA TRUST RENDA IMOBILIÁRIA FII"},
    "PVBI11": {"cnpj": "35652102000176", "name": "VBI PRIME PROPERTIES FII"},
    "TRXF11": {"cnpj": "28548288000152", "name": "TRX REAL ESTATE FII"},
    "IRDM11": {"cnpj": "28830325000110", "name": "IRIDIUM RECEBÍVEIS IMOBILIÁRIOS FII"},
    "KNIP11": {"cnpj": "24960430000113", "name": "KINEA ÍNDICES DE PREÇOS FII"},
}


COMPANY_KINDS = ("acao", "unit")


def _registered(curated: dict[str, dict[str, str]], is_company: bool) -> dict[str, dict[str, str]]:
    listed = {
        ticker: {"cnpj": cnpj, "name": name}
        for ticker, (kind, cnpj, name) in b3_registry().items()
        if cnpj and (kind in COMPANY_KINDS) == is_company
    }
    return {**listed, **curated}


def company_map() -> dict[str, dict[str, str]]:
    """Every B3 company with a known CNPJ: the ones below, plus the ones of the catalogue once it is downloaded."""
    return _registered(B3_CVM_COMPANY_MAP, True)


def fund_map() -> dict[str, dict[str, str]]:
    return _registered(B3_CVM_FII_MAP, False)


def _clean_cnpj(raw: str | None) -> str:
    return re.sub(r"\D+", "", raw or "")


def _clean_b3_ticker(symbol: str) -> str:
    resolved = resolve_ticker_alias(symbol).upper().strip()
    if resolved.endswith(".SA"):
        resolved = resolved[:-3]
    return resolved


def _parse_cvm_float(raw: str | None) -> float | None:
    if raw is None:
        return None
    s = raw.strip()
    if not s:
        return None
    # CVM CSVs use dot as decimal separator (e.g. "123456.7800000000")
    try:
        return float(s.replace(",", "."))
    except ValueError:
        return None


# Investment lines that count as capex; acquisitions of companies and financial assets do not
_CAPEX = re.compile(r"imobiliz|intang[ií]ve|biol[óo]gic|ativos? (?:de contrato|contratua)|software|plantio|capex")
_NOT_CAPEX = re.compile(r"subsidi|controlad|coligad|participaç|empresa|neg[óo]cio")
_NET_INCOME = re.compile(r"(?:lucro|preju[ií]zo).*do per[ií]odo")


def _is_nested(code: str, counted: set[str]) -> bool:
    """True when a parent of ``code`` was already summed, so its detail lines must not be added again."""
    parts = code.split(".")
    return any(".".join(parts[:i]) in counted for i in range(1, len(parts)))


def _open_zip(zip_bytes: bytes) -> zipfile.ZipFile:
    """Open an official ZIP, refusing one that would expand far beyond the real files (about 290 MB in 2025)."""
    zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    if sum(info.file_size for info in zf.infolist()) > MAX_UNCOMPRESSED_BYTES:
        zf.close()
        raise ValueError("Arquivo da CVM maior que o esperado.")
    return zf


def _shares_outstanding(row: dict) -> float | None:
    """Issued shares minus treasury stock, as reported."""
    issued = _parse_cvm_float(row.get("QT_ACAO_TOTAL_CAP_INTEGR"))
    if not issued:
        return None
    shares = issued - (_parse_cvm_float(row.get("QT_ACAO_TOTAL_TESOURO")) or 0.0)
    return shares


def real_shares(reported: float | None, assets_bn: float | None) -> float | None:
    """Some companies report thousands of shares, and nothing in the file says so: their size gives it away.

    With R$ 1,000 or more of assets behind each one of a few shares, or R$ 10,000 in any case, they are thousands.
    """
    if not reported:
        return None
    if not assets_bn:
        return reported * 1000.0 if reported < USUAL_SHARE_COUNT else reported
    per_share = assets_bn * 1e9 / reported
    return reported * 1000.0 if per_share > 10_000 or (per_share > 1_000 and reported < 20_000_000) else reported


def _scale_to_billions(val: float | None, escala: str | None) -> float | None:
    if val is None:
        return None
    esc = (escala or "MIL").strip().upper()
    if esc.startswith("MIL"):
        return val / 1e6
    return val / 1e9


STATEMENT_KINDS = (("dre", "_DRE"), ("bpa", "_BPA"), ("bpp", "_BPP"), ("dfc", "_DFC_MI"), ("dfc_md", "_DFC_MD"))


def _new_bucket() -> dict:
    return {
        "company_name": "",
        "revenue": None,
        "ebit": None,
        "da": None,
        "net_income": None,
        "total_assets": None,
        "cash": 0.0,
        "has_cash": False,
        "debt": 0.0,
        "has_debt": False,
        "equity": None,
        "ocf": None,
        "capex": None,
        "dividends": None,
        "is_bank": False,
        "shares": None,
        "net_income_parent": None,
        "minority_equity": 0.0,
        "counted": {"da": set(), "capex": set(), "dividends": set()},
    }


def _accumulate(b: dict, kind: str, cd: str, ds: str, val_b: float) -> None:
    """Add one account, in R$ billions, to the figures of a period."""
    level = cd.count(".")

    def add(metric: str) -> None:
        if not _is_nested(cd, b["counted"][metric]):
            b["counted"][metric].add(cd)
            b[metric] = (b[metric] or 0.0) + abs(val_b)

    if kind == "dre" and level == 1:
        if cd == "3.01":
            b["revenue"] = val_b
            b["is_bank"] = "intermediação financeira" in ds
        elif "antes do resultado financeiro" in ds:
            b["ebit"] = val_b
        elif _NET_INCOME.search(ds):
            b["net_income"] = val_b
    elif kind == "dre" and level == 2 and ds.startswith("atribuído") and "não controlador" not in ds:
        b["net_income_parent"] = val_b
    elif kind == "bpa":
        if cd == "1":
            b["total_assets"] = val_b
        elif cd in ("1.01.01", "1.01.02") and ("caixa" in ds or "aplicações financeiras" in ds):
            b["cash"] += max(0.0, val_b)
            b["has_cash"] = True
    elif kind == "bpp":
        if level == 2 and ds == "empréstimos e financiamentos":
            b["debt"] += max(0.0, val_b)
            b["has_debt"] = True
        elif level == 2 and "não controladores" in ds:
            b["minority_equity"] = val_b
        elif level == 1 and ds.startswith("patrimônio líquido"):
            b["equity"] = val_b
    elif kind in ("dfc", "dfc_md"):
        if cd == "6.01":
            b["ocf"] = val_b
        elif cd.startswith("6.01.") and ("deprecia" in ds or "amortiza" in ds):
            add("da")
        elif cd.startswith("6.02.") and val_b < 0 and _CAPEX.search(ds) and not _NOT_CAPEX.search(ds):
            add("capex")
        elif cd.startswith("6.03.") and ("dividendo" in ds or "juros sobre capital" in ds or "jcp" in ds):
            add("dividends")


def iter_statement_rows(zf: zipfile.ZipFile, cnpjs: Collection[str]) -> Iterator[tuple[str, str, dict, float]]:
    """(kind, cnpj, row, value in R$ billions) of the consolidated statements of the given companies.

    A company without subsidiaries only files the individual ones, which are then used.
    """
    consolidated: set[str] = set()
    for kind, cnpj, row, value in _statement_rows(zf, cnpjs, "_con_"):
        consolidated.add(cnpj)
        yield kind, cnpj, row, value
    alone = set(cnpjs) - consolidated
    if alone:
        yield from _statement_rows(zf, alone, "_ind_")


def _statement_rows(zf: zipfile.ZipFile, cnpjs: Collection[str], scope: str) -> Iterator[tuple[str, str, dict, float]]:
    for kind, name in STATEMENT_KINDS:
        marker = f"{name}{scope}"
        for fname in [n for n in zf.namelist() if marker.lower() in n.lower() and n.lower().endswith(".csv")]:
            with zf.open(fname, "r") as fobj:
                for row in csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";"):
                    cnpj = _clean_cnpj(row.get("CNPJ_CIA"))
                    if cnpj not in cnpjs:
                        continue
                    if (row.get("ORDEM_EXERC") or "").strip().upper() not in ("ÚLTIMO", "ULTIMO", "PENÚLTIMO", "PENULTIMO"):
                        continue
                    value = _scale_to_billions(_parse_cvm_float(row.get("VL_CONTA")), row.get("ESCALA_MOEDA"))
                    if value is not None:
                        yield kind, cnpj, row, value


def iter_share_counts(zf: zipfile.ZipFile, cnpjs: Collection[str]) -> Iterator[tuple[str, str, float | None]]:
    """(cnpj, reference date, shares outstanding)."""
    for fname in [n for n in zf.namelist() if "composicao_capital" in n.lower()]:
        with zf.open(fname, "r") as fobj:
            for row in csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";"):
                cnpj = _clean_cnpj(row.get("CNPJ_CIA"))
                if cnpj in cnpjs:
                    yield cnpj, (row.get("DT_REFER") or "").strip(), _shares_outstanding(row)


def add_account(bucket: dict, kind: str, row: dict, value: float) -> None:
    bucket["company_name"] = bucket["company_name"] or (row.get("DENOM_CIA") or "").strip()
    _accumulate(bucket, kind, (row.get("CD_CONTA") or "").strip(), (row.get("DS_CONTA") or "").strip().lower(), value)


def bucket_figures(b: dict) -> dict:
    """Figures of a period as stored in the cache."""
    rev = float(b["revenue"] or 0.0)
    ni = float(b["net_income"] or 0.0)
    ebit = b["ebit"]
    da = b["da"]
    if b["is_bank"]:
        b["has_cash"] = b["has_debt"] = False
        ebit = None
    ebitda = (ebit + da) if (ebit is not None and da is not None) else ebit
    cash = b["cash"] if b["has_cash"] else None
    debt = b["debt"] if b["has_debt"] else None
    net_debt = ((debt or 0.0) - (cash or 0.0)) if (debt is not None or cash is not None) else None
    ocf = b["ocf"]
    capex = b["capex"]
    fcf = (ocf - abs(capex)) if (ocf is not None and capex is not None and not b["is_bank"]) else None
    return {
        "revenue": round(rev, 3),
        "ebitda": round(ebitda, 3) if ebitda is not None else None,
        "net_income": round(ni, 3),
        "total_assets": round(b["total_assets"], 3) if b["total_assets"] is not None else None,
        "cash_and_equiv": round(cash, 3) if cash is not None else None,
        "total_debt": round(debt, 3) if debt is not None else None,
        "net_debt": round(net_debt, 3) if net_debt is not None else None,
        "equity": round(b["equity"], 3) if b["equity"] is not None else None,
        "operating_cash_flow": round(ocf, 3) if ocf is not None else None,
        "capex": round(abs(capex), 3) if capex is not None else None,
        "free_cash_flow": round(fcf, 3) if fcf is not None else None,
        "dividends_paid": round(abs(b["dividends"]), 3) if b["dividends"] is not None else None,
        "shares": real_shares(b["shares"], b["total_assets"]),
        # Zero with a profit above it means that the company did not fill in the split
        "net_income_parent": round(b["net_income_parent"], 3) if b["net_income_parent"] else None,
        "equity_parent": round(b["equity"] - b["minority_equity"], 3) if b["equity"] is not None else None,
    }


def parse_cvm_dfp_zip_bytes(
    zip_bytes: bytes,
    cnpj_to_tickers: dict[str, list[str]],
) -> list[dict]:
    """Parse an official CVM DFP ZIP file in memory and extract normalized annual statements.

    Supports both `ÚLTIMO` and `PENÚLTIMO` exercise rows so each annual ZIP can populate up to 2 years.
    Values are normalized to R$ billions using each row's `ESCALA_MOEDA` (`MIL` vs `UNIDADE`).

    Banks and insurers number their accounts differently from other companies (2.03 is equity for WEG and provisions
    for Banco do Brasil), so equity, net income, EBIT, debt and cash are found by account name. Banks have no EBITDA,
    debt or free cash flow: deposits and loans are their operation, not financing.
    """
    if not zip_bytes or not cnpj_to_tickers:
        return []

    buckets: dict[tuple[str, int], dict] = {}
    with _open_zip(zip_bytes) as zf:
        for kind, cnpj, row, value in iter_statement_rows(zf, cnpj_to_tickers):
            end = (row.get("DT_FIM_EXERC") or row.get("DT_REFER") or "").strip()
            if end[:4].isdigit() and len(end) >= 4:
                add_account(buckets.setdefault((cnpj, int(end[:4])), _new_bucket()), kind, row, value)
        for cnpj, day, shares in iter_share_counts(zf, cnpj_to_tickers):
            bucket = buckets.get((cnpj, int(day[:4]) if day[:4].isdigit() else 0))
            if bucket is not None:
                bucket["shares"] = shares

    results: list[dict] = []
    for (cnpj, yr), b in sorted(buckets.items(), key=lambda x: x[0]):
        if b["revenue"] is None and b["net_income"] is None:
            continue
        for ticker in cnpj_to_tickers[cnpj]:
            name = b["company_name"] or B3_CVM_COMPANY_MAP.get(ticker, {}).get("name", ticker)
            results.append({"ticker": ticker, "cnpj": cnpj, "company_name": name, "fiscal_year": yr, **bucket_figures(b)})
    return results


def parse_cvm_fii_zip_bytes(
    zip_bytes: bytes,
    cnpj_to_tickers: dict[str, list[str]],
) -> list[dict]:
    """Parse an official CVM Informe Mensal FII ZIP in memory and return latest month per FII."""
    if not zip_bytes or not cnpj_to_tickers:
        return []

    # Track the latest (reference_date, version) per CNPJ; resubmitted reports replace the previous version
    latest: dict[str, dict] = {}

    def _get_entry(row: dict) -> dict | None:
        cnpj = _clean_cnpj(row.get("CNPJ_Fundo_Classe") or row.get("CNPJ_Fundo") or row.get("CNPJ_FUNDO_CLASSE"))
        ref_dt = (row.get("Data_Referencia") or row.get("DT_REFER") or "").strip()
        if cnpj not in cnpj_to_tickers or not ref_dt:
            return None
        order = (ref_dt, int(_parse_cvm_float(row.get("Versao")) or 1))
        cur = latest.get(cnpj)
        if cur is not None and order < cur["_order"]:
            return None
        if cur is None or order > cur["_order"]:
            latest[cnpj] = {
                "_order": order,
                "cnpj": cnpj,
                "reference_date": ref_dt,
                "fund_name": "",
                "patrimonio_liquido": None,
                "cotas_emitidas": None,
                "vpa": None,
                "caixa_pct": None,
                "alavancagem_pct": None,
                "vacancia_fisica_pct": None,
                "abl_m2": None,
                "cotistas": None,
                "dividend_yield_mensal_pct": None,
                "_total_ativo": None,
                "_disponibilidades": None,
                "_total_passivo": None,
            }
        return latest[cnpj]

    with _open_zip(zip_bytes) as zf:
        names = zf.namelist()
        # 1. geral -> fund_name, reference_date
        for fname in [n for n in names if "geral" in n.lower() and n.lower().endswith(".csv")]:
            with zf.open(fname, "r") as fobj:
                reader = csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";")
                for row in reader:
                    entry = _get_entry(row)
                    if entry is not None:
                        entry["fund_name"] = (row.get("Nome_Fundo_Classe") or row.get("Nome_Fundo") or row.get("DENOM_SOCIAL") or "").strip()

        # 2. complemento -> patrimonio_liquido, cotas_emitidas, vpa, cotistas, DY mensal
        for fname in [n for n in names if "complemento" in n.lower() and n.lower().endswith(".csv")]:
            with zf.open(fname, "r") as fobj:
                reader = csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";")
                for row in reader:
                    entry = _get_entry(row)
                    if entry is None:
                        continue
                    pl = _parse_cvm_float(row.get("Patrimonio_Liquido"))
                    cotas = _parse_cvm_float(row.get("Cotas_Emitidas"))
                    vpa = _parse_cvm_float(row.get("Valor_Patrimonial_Cotas"))
                    if vpa is None and pl is not None and cotas and cotas > 0:
                        vpa = pl / cotas
                    cotistas_f = _parse_cvm_float(row.get("Total_Numero_Cotistas") or row.get("Numero_Cotistas"))
                    dy_m = _parse_cvm_float(
                        row.get("Percentual_Dividend_Yield_Mes")
                        or row.get("Percentual_Rentabilidade_Efetiva_Mes")
                    )
                    if pl is not None:
                        entry["patrimonio_liquido"] = pl
                    if cotas is not None:
                        entry["cotas_emitidas"] = cotas
                    if vpa is not None:
                        entry["vpa"] = vpa
                    if cotistas_f is not None:
                        entry["cotistas"] = int(round(cotistas_f))
                    if dy_m:  # many administrators send 0 when they do not fill in the field
                        # CVM reports ratios either as decimal (0.0085) or percentage (0.85)
                        entry["dividend_yield_mensal_pct"] = round(dy_m * 100.0 if abs(dy_m) < 0.08 else dy_m, 3)

        # 3. ativo_passivo -> caixa_pct, alavancagem_pct
        for fname in [n for n in names if "ativo_passivo" in n.lower() and n.lower().endswith(".csv")]:
            with zf.open(fname, "r") as fobj:
                reader = csv.DictReader(io.TextIOWrapper(fobj, encoding="latin-1", errors="replace"), delimiter=";")
                for row in reader:
                    entry = _get_entry(row)
                    if entry is None:
                        continue
                    disp = _parse_cvm_float(row.get("Total_Necessidades_Liquidez") or row.get("Disponibilidades"))
                    ativo_tot = _parse_cvm_float(row.get("Total_Investido") or row.get("Ativo_Total"))
                    # Leverage is debt for properties and securitized receivables, not income payable to holders
                    debts = [
                        _parse_cvm_float(row.get(col))
                        for col in ("Obrigacoes_Aquisicao_Imoveis", "Obrigacoes_Securitizacao_Recebiveis")
                        if col in row
                    ]
                    passivo = sum(d or 0.0 for d in debts) if debts else _parse_cvm_float(row.get("Total_Passivo"))
                    if disp is not None:
                        entry["_disponibilidades"] = disp
                    if ativo_tot is not None:
                        entry["_total_ativo"] = ativo_tot
                    if passivo is not None:
                        entry["_total_passivo"] = passivo

    out: list[dict] = []
    for cnpj, entry in latest.items():
        denom = entry["patrimonio_liquido"] or entry["_total_ativo"]
        if denom and denom > 0:
            if entry["_disponibilidades"] is not None:
                entry["caixa_pct"] = round(max(0.0, min(100.0, (entry["_disponibilidades"] / denom) * 100.0)), 2)
            if entry["_total_passivo"] is not None:
                entry["alavancagem_pct"] = round(max(0.0, (entry["_total_passivo"] / denom) * 100.0), 2)

        for ticker in cnpj_to_tickers.get(cnpj, []):
            out.append(
                {
                    "ticker": ticker,
                    "cnpj": cnpj,
                    "fund_name": entry["fund_name"] or B3_CVM_FII_MAP.get(ticker, {}).get("name", ticker),
                    "reference_date": entry["reference_date"],
                    "patrimonio_liquido": round(entry["patrimonio_liquido"], 2) if entry["patrimonio_liquido"] is not None else None,
                    "cotas_emitidas": round(entry["cotas_emitidas"], 2) if entry["cotas_emitidas"] is not None else None,
                    "vpa": round(entry["vpa"], 4) if entry["vpa"] is not None else None,
                    "caixa_pct": entry["caixa_pct"],
                    "alavancagem_pct": entry["alavancagem_pct"],
                    "vacancia_fisica_pct": entry["vacancia_fisica_pct"],
                    "abl_m2": entry["abl_m2"],
                    "cotistas": entry["cotistas"],
                    "dividend_yield_mensal_pct": entry["dividend_yield_mensal_pct"],
                }
            )
    return out


def upsert_cvm_statements(db: Session, parsed_rows: list[dict]) -> list[str]:
    now = datetime.now(timezone.utc)
    synced_tickers: set[str] = set()
    for r in parsed_rows:
        existing = (
            db.query(CvmStatementCache)
            .filter(
                CvmStatementCache.ticker == r["ticker"],
                CvmStatementCache.fiscal_year == r["fiscal_year"],
            )
            .first()
        )
        if existing is None:
            existing = CvmStatementCache(
                ticker=r["ticker"],
                cnpj=r["cnpj"],
                company_name=r["company_name"],
                fiscal_year=r["fiscal_year"],
            )
            db.add(existing)
        existing.cnpj = r["cnpj"]
        existing.company_name = r["company_name"]
        existing.revenue = r["revenue"]
        existing.ebitda = r["ebitda"]
        existing.net_income = r["net_income"]
        existing.total_assets = r["total_assets"]
        existing.cash_and_equiv = r["cash_and_equiv"]
        existing.total_debt = r["total_debt"]
        existing.net_debt = r["net_debt"]
        existing.equity = r["equity"]
        existing.operating_cash_flow = r["operating_cash_flow"]
        existing.capex = r["capex"]
        existing.free_cash_flow = r["free_cash_flow"]
        existing.dividends_paid = r["dividends_paid"]
        existing.shares = r["shares"] or existing.shares  # the previous year in a newer file has no share count
        existing.net_income_parent = r["net_income_parent"]
        existing.equity_parent = r["equity_parent"]
        existing.source = "cvm_dfp"
        existing.updated_at = now
        synced_tickers.add(r["ticker"])
    db.commit()
    return sorted(synced_tickers)


def upsert_cvm_fiis(db: Session, parsed_rows: list[dict]) -> list[str]:
    now = datetime.now(timezone.utc)
    synced: set[str] = set()
    for r in parsed_rows:
        existing = db.query(CvmFiiCache).filter(CvmFiiCache.ticker == r["ticker"]).first()
        if existing is None:
            existing = CvmFiiCache(
                ticker=r["ticker"],
                cnpj=r["cnpj"],
                fund_name=r["fund_name"],
                reference_date=r["reference_date"],
            )
            db.add(existing)
        existing.cnpj = r["cnpj"]
        existing.fund_name = r["fund_name"]
        existing.reference_date = r["reference_date"]
        existing.patrimonio_liquido = r["patrimonio_liquido"]
        existing.cotas_emitidas = r["cotas_emitidas"]
        existing.vpa = r["vpa"]
        existing.caixa_pct = r["caixa_pct"]
        existing.alavancagem_pct = r["alavancagem_pct"]
        existing.vacancia_fisica_pct = r["vacancia_fisica_pct"]
        existing.abl_m2 = r["abl_m2"]
        existing.cotistas = r["cotistas"]
        existing.dividend_yield_mensal_pct = r["dividend_yield_mensal_pct"]
        existing.source = "cvm_inf_mensal"
        existing.updated_at = now
        synced.add(r["ticker"])
    db.commit()
    return sorted(synced)


def get_cached_cvm_financials(db: Session, symbol: str) -> list[FinancialYearRow]:
    ticker = _clean_b3_ticker(symbol)
    rows = (
        db.query(CvmStatementCache)
        .filter(CvmStatementCache.ticker == ticker)
        .order_by(CvmStatementCache.fiscal_year.asc())
        .all()
    )
    out: list[FinancialYearRow] = []
    for r in rows[-5:]:
        rev = float(r.revenue or 0.0)
        ni = float(r.net_income or 0.0)
        ebitda = float(r.ebitda) if r.ebitda is not None else None
        out.append(
            FinancialYearRow(
                year=str(r.fiscal_year),
                revenue=round(rev, 2),
                ebitda=round(ebitda, 2) if ebitda is not None else None,
                net_income=round(ni, 2),
                ebitda_margin_pct=round((ebitda / rev) * 100.0, 1) if (ebitda is not None and rev > 0) else None,
                net_margin_pct=round((ni / rev) * 100.0, 1) if rev > 0 else None,
                total_assets=round(r.total_assets, 2) if r.total_assets is not None else None,
                cash_and_equiv=round(r.cash_and_equiv, 2) if r.cash_and_equiv is not None else None,
                total_debt=round(r.total_debt, 2) if r.total_debt is not None else None,
                net_debt=round(r.net_debt, 2) if r.net_debt is not None else None,
                equity=round(r.equity, 2) if r.equity is not None else None,
                operating_cash_flow=round(r.operating_cash_flow, 2) if r.operating_cash_flow is not None else None,
                capex=round(r.capex, 2) if r.capex is not None else None,
                free_cash_flow=round(r.free_cash_flow, 2) if r.free_cash_flow is not None else None,
                dividends_paid=round(r.dividends_paid, 2) if r.dividends_paid is not None else None,
            )
        )
    return out


def get_cached_cvm_fii(db: Session, ticker: str) -> CvmFiiOfficialOut | None:
    tk = _clean_b3_ticker(ticker)
    row = db.query(CvmFiiCache).filter(CvmFiiCache.ticker == tk).first()
    if row is None:
        return None
    return CvmFiiOfficialOut(
        ticker=row.ticker,
        cnpj=row.cnpj,
        fund_name=row.fund_name,
        reference_date=row.reference_date,
        patrimonio_liquido=row.patrimonio_liquido,
        cotas_emitidas=row.cotas_emitidas,
        vpa=row.vpa,
        caixa_pct=row.caixa_pct,
        alavancagem_pct=row.alavancagem_pct,
        vacancia_fisica_pct=row.vacancia_fisica_pct,
        abl_m2=row.abl_m2,
        cotistas=row.cotistas,
        dividend_yield_mensal_pct=row.dividend_yield_mensal_pct,
        source=row.source,
        updated_at=row.updated_at,
    )


def get_cached_cvm_fiis_map(db: Session) -> dict[str, CvmFiiOfficialOut]:
    rows = db.query(CvmFiiCache).all()
    return {
        row.ticker.upper(): CvmFiiOfficialOut(
            ticker=row.ticker,
            cnpj=row.cnpj,
            fund_name=row.fund_name,
            reference_date=row.reference_date,
            patrimonio_liquido=row.patrimonio_liquido,
            cotas_emitidas=row.cotas_emitidas,
            vpa=row.vpa,
            caixa_pct=row.caixa_pct,
            alavancagem_pct=row.alavancagem_pct,
            vacancia_fisica_pct=row.vacancia_fisica_pct,
            abl_m2=row.abl_m2,
            cotistas=row.cotistas,
            dividend_yield_mensal_pct=row.dividend_yield_mensal_pct,
            source=row.source,
            updated_at=row.updated_at,
        )
        for row in rows
    }


def get_cvm_sync_status(db: Session) -> CvmSyncStatusOut:
    stmt_rows = db.query(CvmStatementCache).all()
    fii_rows = db.query(CvmFiiCache).all()
    tickers = sorted({r.ticker for r in stmt_rows})
    fiis = sorted({r.ticker for r in fii_rows})
    timestamps = [r.updated_at for r in stmt_rows if r.updated_at] + [r.updated_at for r in fii_rows if r.updated_at]
    latest_ts = max(timestamps) if timestamps else None
    return CvmSyncStatusOut(
        dfp_companies_cached=len(tickers),
        dfp_rows_cached=len(stmt_rows),
        fii_funds_cached=len(fiis),
        cached_tickers=tickers,
        cached_fiis=fiis,
        last_updated_at=latest_ts,
    )


def sync_cvm_open_data(
    db: Session,
    tickers: list[str] | None = None,
    years: list[int] | None = None,
    include_dfp: bool = True,
    include_fiis: bool = True,
) -> CvmSyncResponse:
    """Download and cache official CVM Dados Abertos ZIP packages on demand."""
    from app.services.cvm_quarterly import sync_quarterly  # it builds on this module

    today = date.today()
    target_years = years or [today.year - 2, today.year - 1]
    warnings: list[str] = []

    companies, funds = company_map(), fund_map()
    if tickers:
        clean_set = {_clean_b3_ticker(t) for t in tickers}
    else:
        portfolio_tickers = {_clean_b3_ticker(a.ticker) for a in db.query(Asset).all()}
        clean_set = portfolio_tickers | set(companies) | set(funds)

    dfp_saved = 0
    fii_saved = 0
    synced_tickers: set[str] = set()
    synced_fiis: set[str] = set()
    quarterly: set[str] = set()

    with httpx.Client(timeout=25.0, headers=CVM_HEADERS, follow_redirects=True) as client:
        if include_dfp:
            cnpj_to_tks: dict[str, list[str]] = {}
            for tk in clean_set:
                meta = companies.get(tk)
                if meta:
                    cnpj_to_tks.setdefault(meta["cnpj"], []).append(tk)

            if cnpj_to_tks:
                for yr in sorted(set(target_years)):
                    url = CVM_DFP_URL.format(year=yr)
                    try:
                        resp = client.get(url)
                        if resp.status_code != 200:
                            warnings.append(f"CVM DFP {yr}: HTTP {resp.status_code}.")
                            continue
                        parsed = parse_cvm_dfp_zip_bytes(resp.content, cnpj_to_tks)
                        if parsed:
                            tks = upsert_cvm_statements(db, parsed)
                            dfp_saved += len(parsed)
                            synced_tickers.update(tks)
                    except Exception as exc:
                        warnings.append(f"CVM DFP {yr} indisponível ({type(exc).__name__}).")

                # After the annual reports: the last 12 months start from them
                quarterly.update(sync_quarterly(db, client, cnpj_to_tks, today, warnings))

        if include_fiis:
            fii_cnpj_to_tks: dict[str, list[str]] = {}
            for tk in clean_set:
                meta = funds.get(tk)
                if meta:
                    fii_cnpj_to_tks.setdefault(meta["cnpj"], []).append(tk)

            if fii_cnpj_to_tks:
                fii_years = [today.year, today.year - 1]
                for yr in fii_years:
                    url = CVM_FII_URL.format(year=yr)
                    try:
                        resp = client.get(url)
                        if resp.status_code != 200:
                            continue
                        parsed = parse_cvm_fii_zip_bytes(resp.content, fii_cnpj_to_tks)
                        if parsed:
                            fks = upsert_cvm_fiis(db, parsed)
                            fii_saved += len(parsed)
                            synced_fiis.update(fks)
                            break
                    except Exception as exc:
                        warnings.append(f"CVM FII {yr} indisponível ({type(exc).__name__}).")

    return CvmSyncResponse(
        dfp_rows_saved=dfp_saved,
        fii_rows_saved=fii_saved,
        quarterly_saved=len(quarterly),
        synced_tickers=sorted(synced_tickers),
        synced_fiis=sorted(synced_fiis),
        warnings=warnings,
        status=get_cvm_sync_status(db),
    )
