"""Tax classification of assets, income (dividend/JCP) helpers and pt-BR formatting.

The asset class drives allocation; the fiscal kind drives taxation. They differ for ETFs, BDRs and options
traded on B3, which never have the R$ 20,000 stock exemption.
"""

from datetime import date, timedelta
import re

from app.market_db import b3_kind
from app.models import Asset, Transaction
from app.services.fixed_income import _brazil_national_holidays

B3_UNITS = frozenset({
    "TAEE11", "KLBN11", "SANB11", "BPAC11", "SAPR11", "ALUP11", "ENGI11", "IGTI11", "BIDI11", "PARD11",
    "BRBI11", "RNEW11", "AURE11", "MODL11", "TIET11", "SULA11", "GETT11", "PPLA11",
})
B3_BOND_ETFS = frozenset({
    "IMAB11", "B5P211", "FIXA11", "IRFM11", "IB5M11", "IMBB11", "B5MB11", "LFTS11", "LFTB11", "NTNS11", "DEBB11",
    "PACB11", "FIXX11",
})
B3_EQUITY_ETFS = frozenset({
    "BOVA11", "BOVV11", "BOVB11", "BOVX11", "XBOV11", "IVVB11", "SPXI11", "SPXB11", "SMAL11", "SMAC11", "HASH11",
    "DIVO11", "NDIV11", "NASD11", "WRLD11", "PIBB11", "BRAX11", "FIND11", "MATB11", "GOVE11", "ISUS11", "ECOO11",
    "ACWI11", "EURP11", "XINA11", "GOLD11", "TECK11", "QBTC11", "QETH11", "BITH11", "ETHE11", "BITI11", "SOLH11",
    "USTK11", "TECB11", "DNAI11", "ESGB11", "AGRI11", "UTLL11",
})
STABLECOINS = frozenset({"USDT", "USDC", "DAI", "BRZ", "BUSD", "TUSD", "FDUSD", "PYUSD", "USDP", "EURC"})

_BDR = re.compile(r"^[A-Z0-9]{4}3[1-59]$")
_OPTION = re.compile(r"^[A-Z]{4}[A-X]\d{1,3}(?:W[1-5])?E?$")
_JCP_NOTE = re.compile(r"\bjcp\b|juros sobre (?:o )?capital", re.IGNORECASE)
_EXEMPT_BOND = re.compile(r"\b(?:LCI|LCA|LCD|CRI|CRA|LIG)\b|INCENTIVAD", re.IGNORECASE)

INCOME_TYPES = ("dividend", "jcp")


def is_option_ticker(ticker: str) -> bool:
    return bool(_OPTION.match(ticker.upper()))


def fiscal_kind(asset: Asset) -> str:
    """Return acao, etf, etf_rf, bdr, opcao, fii, renda_fixa, exterior or cripto."""
    ticker = asset.ticker.upper().removesuffix(".SA")
    cls = asset.asset_class
    if cls in ("renda_fixa", "cripto"):
        return cls
    if ticker in B3_BOND_ETFS:
        return "etf_rf"
    if ticker in B3_EQUITY_ETFS:
        return "etf"
    if asset.currency == "BRL" and _BDR.match(ticker):
        return "bdr"
    if cls == "fiis":
        return "fii"
    if cls == "internacional":
        # A BRL asset ending in 11 is listed on B3, so it is a local ETF and not a foreign investment
        return "etf" if asset.currency == "BRL" and re.match(r"^[A-Z0-9]{4}11$", ticker) else "exterior"
    if is_option_ticker(ticker):
        return "opcao"
    if is_ambiguous_unit(asset):
        return "etf"
    if b3_kind(ticker) == "etf":
        return "etf"
    return "acao"


def is_ambiguous_unit(asset: Asset) -> bool:
    """A stock-class ticker ending in 11 that is neither a known unit nor a known ETF."""
    ticker = asset.ticker.upper().removesuffix(".SA")
    return (
        asset.asset_class == "acoes_br"
        and bool(re.match(r"^[A-Z0-9]{4}11$", ticker))
        and ticker not in B3_UNITS | B3_EQUITY_ETFS | B3_BOND_ETFS
        and b3_kind(ticker) not in ("unit", "etf")  # B3 itself tells them apart
    )


def rfb_group_code(asset: Asset) -> tuple[str, str]:
    """Return the IRPF 'Bens e Direitos' group and code."""
    kind = fiscal_kind(asset)
    if kind == "acao":
        return "03 - Participações Societárias", "01 - Ações (inclusive as listadas em bolsa)"
    if kind == "exterior":
        return "03 - Participações Societárias", "01 - Ações / ETFs no Exterior (Lei 14.754/2023)"
    if kind == "fii":
        return "07 - Fundos", "03 - Fundos de Investimento Imobiliário (FII)"
    if kind == "etf":
        return "07 - Fundos", "06 - ETF - Entidade de investimento (Lei 14.754/2023)"
    if kind == "etf_rf":
        return "07 - Fundos", "08 - Fundos de Índice de Renda Fixa (Lei 13.043/2014)"
    if kind in ("bdr", "opcao"):
        return "04 - Aplicações e Investimentos", "04 - Ativos negociados em bolsa no Brasil (BDRs, opções e outros)"
    if kind == "renda_fixa":
        if _EXEMPT_BOND.search(f"{asset.ticker} {asset.name}"):
            return "04 - Aplicações e Investimentos", "03 - Títulos isentos (LCI, LCA, CRI, CRA, LIG, incentivadas)"
        return "04 - Aplicações e Investimentos", "02 - Títulos públicos e privados sujeitos à tributação (Tesouro/CDB)"
    ticker = asset.ticker.upper()
    if ticker == "BTC":
        return "08 - Criptoativos", "01 - Criptoativo Bitcoin (BTC)"
    if ticker in STABLECOINS:
        return "08 - Criptoativos", "03 - Stablecoins"
    return "08 - Criptoativos", "02 - Outras criptomoedas (altcoins)"


def jcp_withholding_rate(paid_on: date) -> float:
    """IRRF on interest on equity: 15% until 2025, 17.5% from 2026 on (LC 224/2025)."""
    return 0.175 if paid_on.year >= 2026 else 0.15


def income_gross_brl(tx: Transaction) -> float:
    return tx.quantity * tx.unit_price * tx.fx_rate


def income_net_brl(tx: Transaction) -> float:
    """Cash actually received. For JCP, ``fees`` stores the tax withheld at source."""
    withheld = tx.fees * tx.fx_rate if tx.tx_type == "jcp" else 0.0
    return income_gross_brl(tx) - withheld


def is_jcp_booked_as_dividend(tx: Transaction) -> bool:
    return tx.tx_type == "dividend" and bool(_JCP_NOTE.search(tx.notes or ""))


def last_business_day_of_next_month(ym: str) -> date:
    """Due date of the monthly DARF for operations in ``ym`` (YYYY-MM)."""
    year, month = int(ym[:4]), int(ym[5:7])
    due = date(year + (month + 1) // 12, (month + 1) % 12 + 1, 1) - timedelta(days=1)
    # Banks do not open to the public on December 31st
    while due.weekday() >= 5 or due in _brazil_national_holidays(due.year) or (due.month, due.day) == (12, 31):
        due -= timedelta(days=1)
    return due


def fmt_number(value: float, decimals: int = 2) -> str:
    """1234.5 -> '1.234,50'"""
    return f"{value:,.{decimals}f}".translate(str.maketrans(",.", ".,"))


def fmt_signed(value: float, decimals: int = 2) -> str:
    """2.5 -> '+2,50'"""
    return f"{'+' if value >= 0 else ''}{fmt_number(value, decimals)}"


def fmt_quantity(value: float) -> str:
    """Up to 8 decimals, without trailing zeros or scientific notation."""
    text = fmt_number(value, 8).rstrip("0")
    return text.rstrip(",")
