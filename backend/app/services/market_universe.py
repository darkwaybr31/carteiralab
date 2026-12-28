"""
Independent, unbiased market universe organized by strict institutional peer groups
(Bloomberg RV methodology), with updated B3 tickers (EMBJ3, AXIA3, ISAE4, BRAV3)
and automatic aliasing for legacy codes.
"""

from app.market_db import b3_asset_class

TICKER_ALIASES: dict[str, str] = {
    "EMBR3": "EMBJ3.SA",
    "EMBR3.SA": "EMBJ3.SA",
    "ERJ": "EMBJ",
    "ELET3": "AXIA3.SA",
    "ELET3.SA": "AXIA3.SA",
    "ELET6": "AXIA6.SA",
    "ELET6.SA": "AXIA6.SA",
    "TRPL4": "ISAE4.SA",
    "TRPL4.SA": "ISAE4.SA",
    "TRPL3": "ISAE3.SA",
    "TRPL3.SA": "ISAE3.SA",
    "RRRP3": "BRAV3.SA",
    "RRRP3.SA": "BRAV3.SA",
}

# Map sister share classes / ADRs to their canonical MARKET_UNIVERSE entry for sector peer lookup
EQUIVALENT_UNIVERSE_MAP: dict[str, str] = {
    "EMBJ": "EMBJ3.SA",
    "AXIA6.SA": "AXIA3.SA",
    "ISAE3.SA": "ISAE4.SA",
}

# Known B3 stock Units & ETFs ending in '11' so they are never misclassified as FIIs
B3_NON_FII_11: set[str] = {
    "TAEE11",
    "SANB11",
    "BPAC11",
    "ALUP11",
    "KLBN11",
    "ENGI11",
    "SAPR11",
    "IGTI11",
    "PARD11",
    "BOVA11",
    "IVVB11",
    "SMAL11",
    "DIVO11",
    "HASH11",
    "IMAB11",
    "B5P211",
    "FIXA11",
    "NASD11",
    "SPXI11",
}


def resolve_ticker_alias(symbol: str) -> str:
    sym = symbol.strip().upper()
    return TICKER_ALIASES.get(sym, sym)


def infer_market_asset_class(symbol: str) -> str:
    """Infer asset class accurately, distinguishing B3 Units/ETFs ending in 11 from FIIs."""
    entry = find_market_entry(symbol)
    if entry:
        return entry["asset_class"]
    up = resolve_ticker_alias(symbol)
    if up.endswith("-USD"):
        return "cripto"
    if up.endswith(".SA"):
        clean = up.replace(".SA", "")
        registered = b3_asset_class(clean)
        if registered:
            return registered
        if clean.endswith("11") and clean not in B3_NON_FII_11:
            return "fiis"
        return "acoes_br"
    return "internacional"


def infer_currency_from_symbol(symbol: str) -> str:
    entry = find_market_entry(symbol)
    if entry:
        return entry["currency"]
    up = resolve_ticker_alias(symbol)
    if up.endswith(".SA"):
        return "BRL"
    if up.endswith((".PA", ".DE", ".AS", ".MI", ".MC")):
        return "EUR"
    if up.endswith(".TO"):
        return "CAD"
    if up.endswith(".L"):
        return "GBP"
    return "USD"


MARKET_UNIVERSE: list[dict] = [
    # ==================== AVIAÇÃO & AEROESPACIAL (GLOBAL) ====================
    {
        "symbol": "EMBJ3.SA", "ticker": "EMBJ3", "name": "Embraer S.A. (ex-EMBR3)",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Aviação & Aeroespacial (Fabricantes)", "sector": "Aviação e Defesa",
        "price": 58.40, "pe_ratio": 21.8, "pb_ratio": 2.70, "ev_ebitda": 11.9,
        "dividend_yield_pct": 0.4, "roe_pct": 13.1, "roic_pct": 11.6,
        "net_margin_pct": 7.1, "debt_ebitda": 0.8, "lpa": 2.68, "vpa": 21.63, "dpa_12m": 0.23,
    },
    {
        "symbol": "BA", "ticker": "BA", "name": "The Boeing Company",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Aviação & Aeroespacial (Fabricantes)", "sector": "Aviação e Defesa",
        "price": 176.50, "pe_ratio": None, "pb_ratio": None, "ev_ebitda": 24.5,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": -4.2,
        "net_margin_pct": -6.8, "debt_ebitda": 8.2, "lpa": -5.40, "vpa": -18.50, "dpa_12m": 0.0,
    },
    {
        "symbol": "AIR.PA", "ticker": "AIR.PA", "name": "Airbus SE",
        "market": "GLOBAL", "asset_class": "internacional", "currency": "EUR",
        "peer_group": "Aviação & Aeroespacial (Fabricantes)", "sector": "Aviação e Defesa",
        "price": 158.20, "pe_ratio": 27.4, "pb_ratio": 6.10, "ev_ebitda": 14.2,
        "dividend_yield_pct": 1.3, "roe_pct": 22.8, "roic_pct": 18.5,
        "net_margin_pct": 6.2, "debt_ebitda": -0.9, "lpa": 5.77, "vpa": 25.93, "dpa_12m": 2.06,
    },
    {
        "symbol": "BBD-B.TO", "ticker": "BBD-B", "name": "Bombardier Inc.",
        "market": "GLOBAL", "asset_class": "internacional", "currency": "CAD",
        "peer_group": "Aviação & Aeroespacial (Fabricantes)", "sector": "Aviação Executiva",
        "price": 98.40, "pe_ratio": 19.6, "pb_ratio": None, "ev_ebitda": 10.4,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": 14.8,
        "net_margin_pct": 5.8, "debt_ebitda": 3.4, "lpa": 5.02, "vpa": None, "dpa_12m": 0.0,
    },
    {
        "symbol": "TXT", "ticker": "TXT", "name": "Textron Inc. (Cessna / Bell)",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Aviação & Aeroespacial (Fabricantes)", "sector": "Aviação e Defesa",
        "price": 82.90, "pe_ratio": 15.2, "pb_ratio": 2.15, "ev_ebitda": 10.8,
        "dividend_yield_pct": 0.1, "roe_pct": 14.4, "roic_pct": 11.2,
        "net_margin_pct": 6.6, "debt_ebitda": 1.5, "lpa": 5.45, "vpa": 38.56, "dpa_12m": 0.08,
    },

    # ==================== EQUIPAMENTOS ELÉTRICOS & AUTOMAÇÃO (GLOBAL) ====================
    {
        "symbol": "WEGE3.SA", "ticker": "WEGE3", "name": "WEG S.A.",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Equipamentos Elétricos & Automação", "sector": "Bens Industriais",
        "price": 52.40, "pe_ratio": 34.2, "pb_ratio": 10.80, "ev_ebitda": 25.4,
        "dividend_yield_pct": 1.6, "roe_pct": 31.5, "roic_pct": 36.2,
        "net_margin_pct": 16.4, "debt_ebitda": -0.4, "lpa": 1.53, "vpa": 4.85, "dpa_12m": 0.84,
    },
    {
        "symbol": "ETN", "ticker": "ETN", "name": "Eaton Corporation plc",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Equipamentos Elétricos & Automação", "sector": "Bens Industriais",
        "price": 342.10, "pe_ratio": 34.8, "pb_ratio": 7.20, "ev_ebitda": 24.6,
        "dividend_yield_pct": 1.1, "roe_pct": 21.4, "roic_pct": 15.8,
        "net_margin_pct": 15.2, "debt_ebitda": 1.4, "lpa": 9.83, "vpa": 47.51, "dpa_12m": 3.76,
    },
    {
        "symbol": "ROK", "ticker": "ROK", "name": "Rockwell Automation Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Equipamentos Elétricos & Automação", "sector": "Automação Industrial",
        "price": 286.40, "pe_ratio": 30.2, "pb_ratio": 8.60, "ev_ebitda": 21.8,
        "dividend_yield_pct": 1.8, "roe_pct": 28.5, "roic_pct": 18.4,
        "net_margin_pct": 12.6, "debt_ebitda": 1.9, "lpa": 9.48, "vpa": 33.30, "dpa_12m": 5.16,
    },
    {
        "symbol": "SU.PA", "ticker": "SU.PA", "name": "Schneider Electric SE",
        "market": "GLOBAL", "asset_class": "internacional", "currency": "EUR",
        "peer_group": "Equipamentos Elétricos & Automação", "sector": "Equipamentos Elétricos",
        "price": 244.80, "pe_ratio": 29.5, "pb_ratio": 4.95, "ev_ebitda": 19.4,
        "dividend_yield_pct": 1.5, "roe_pct": 16.9, "roic_pct": 13.5,
        "net_margin_pct": 11.4, "debt_ebitda": 1.3, "lpa": 8.30, "vpa": 49.45, "dpa_12m": 3.67,
    },
    {
        "symbol": "SIE.DE", "ticker": "SIE.DE", "name": "Siemens AG",
        "market": "GLOBAL", "asset_class": "internacional", "currency": "EUR",
        "peer_group": "Equipamentos Elétricos & Automação", "sector": "Automação Industrial",
        "price": 192.60, "pe_ratio": 18.4, "pb_ratio": 2.90, "ev_ebitda": 14.5,
        "dividend_yield_pct": 2.6, "roe_pct": 16.2, "roic_pct": 12.1,
        "net_margin_pct": 10.9, "debt_ebitda": 1.6, "lpa": 10.47, "vpa": 66.41, "dpa_12m": 5.01,
    },

    # ==================== AUTOPEÇAS & IMPLEMENTOS RODOVIÁRIOS (BR) ====================
    {
        "symbol": "RAPT4.SA", "ticker": "RAPT4", "name": "Randoncorp PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Autopeças & Implementos (BR)", "sector": "Autopeças",
        "price": 10.60, "pe_ratio": 8.9, "pb_ratio": 1.15, "ev_ebitda": 5.2,
        "dividend_yield_pct": 5.2, "roe_pct": 13.4, "roic_pct": 12.1,
        "net_margin_pct": 4.8, "debt_ebitda": 2.1, "lpa": 1.19, "vpa": 9.22, "dpa_12m": 0.55,
    },
    {
        "symbol": "TUPY3.SA", "ticker": "TUPY3", "name": "Tupy ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Autopeças & Implementos (BR)", "sector": "Autopeças",
        "price": 23.40, "pe_ratio": 9.6, "pb_ratio": 0.98, "ev_ebitda": 4.7,
        "dividend_yield_pct": 4.1, "roe_pct": 10.6, "roic_pct": 9.8,
        "net_margin_pct": 4.2, "debt_ebitda": 1.8, "lpa": 2.44, "vpa": 23.88, "dpa_12m": 0.96,
    },
    {
        "symbol": "FRAS3.SA", "ticker": "FRAS3", "name": "Frasle Mobility ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Autopeças & Implementos (BR)", "sector": "Autopeças",
        "price": 22.10, "pe_ratio": 14.8, "pb_ratio": 2.75, "ev_ebitda": 8.6,
        "dividend_yield_pct": 2.9, "roe_pct": 19.2, "roic_pct": 16.5,
        "net_margin_pct": 10.8, "debt_ebitda": 1.2, "lpa": 1.49, "vpa": 8.04, "dpa_12m": 0.64,
    },
    {
        "symbol": "POMO4.SA", "ticker": "POMO4", "name": "Marcopolo PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Autopeças & Implementos (BR)", "sector": "Material Rodoviário",
        "price": 8.15, "pe_ratio": 7.6, "pb_ratio": 2.15, "ev_ebitda": 5.8,
        "dividend_yield_pct": 7.8, "roe_pct": 29.4, "roic_pct": 24.1,
        "net_margin_pct": 13.6, "debt_ebitda": 0.4, "lpa": 1.07, "vpa": 3.79, "dpa_12m": 0.64,
    },

    # ==================== BANCOS BRASIL ====================
    {
        "symbol": "ITUB4.SA", "ticker": "ITUB4", "name": "Itaú Unibanco PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Bancos Brasil", "sector": "Financeiro",
        "price": 36.90, "pe_ratio": 8.7, "pb_ratio": 1.85, "ev_ebitda": None,
        "dividend_yield_pct": 7.4, "roe_pct": 22.1, "roic_pct": None,
        "net_margin_pct": 21.8, "debt_ebitda": None, "lpa": 4.24, "vpa": 19.95, "dpa_12m": 2.73,
    },
    {
        "symbol": "BBAS3.SA", "ticker": "BBAS3", "name": "Banco do Brasil ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Bancos Brasil", "sector": "Financeiro",
        "price": 27.80, "pe_ratio": 4.5, "pb_ratio": 0.88, "ev_ebitda": None,
        "dividend_yield_pct": 9.8, "roe_pct": 20.4, "roic_pct": None,
        "net_margin_pct": 19.2, "debt_ebitda": None, "lpa": 6.18, "vpa": 31.59, "dpa_12m": 2.72,
    },
    {
        "symbol": "BBDC4.SA", "ticker": "BBDC4", "name": "Bradesco PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Bancos Brasil", "sector": "Financeiro",
        "price": 14.20, "pe_ratio": 7.8, "pb_ratio": 0.92, "ev_ebitda": None,
        "dividend_yield_pct": 6.8, "roe_pct": 12.6, "roic_pct": None,
        "net_margin_pct": 14.5, "debt_ebitda": None, "lpa": 1.82, "vpa": 15.43, "dpa_12m": 0.97,
    },
    {
        "symbol": "SANB11.SA", "ticker": "SANB11", "name": "Santander Brasil Unit",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Bancos Brasil", "sector": "Financeiro",
        "price": 29.20, "pe_ratio": 8.4, "pb_ratio": 1.18, "ev_ebitda": None,
        "dividend_yield_pct": 7.0, "roe_pct": 15.6, "roic_pct": None,
        "net_margin_pct": 16.8, "debt_ebitda": None, "lpa": 3.48, "vpa": 24.75, "dpa_12m": 2.04,
    },
    {
        "symbol": "BPAC11.SA", "ticker": "BPAC11", "name": "BTG Pactual Unit",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Bancos Brasil", "sector": "Financeiro",
        "price": 35.40, "pe_ratio": 11.4, "pb_ratio": 2.45, "ev_ebitda": None,
        "dividend_yield_pct": 3.4, "roe_pct": 23.2, "roic_pct": None,
        "net_margin_pct": 46.5, "debt_ebitda": None, "lpa": 3.11, "vpa": 14.45, "dpa_12m": 1.20,
    },

    # ==================== SEGUROS BRASIL ====================
    {
        "symbol": "BBSE3.SA", "ticker": "BBSE3", "name": "BB Seguridade ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Seguros Brasil", "sector": "Seguros",
        "price": 36.40, "pe_ratio": 9.1, "pb_ratio": 6.40, "ev_ebitda": None,
        "dividend_yield_pct": 9.4, "roe_pct": 72.0, "roic_pct": 64.0,
        "net_margin_pct": 68.5, "debt_ebitda": 0.0, "lpa": 4.00, "vpa": 5.69, "dpa_12m": 3.42,
    },
    {
        "symbol": "CXSE3.SA", "ticker": "CXSE3", "name": "Caixa Seguridade ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Seguros Brasil", "sector": "Seguros",
        "price": 15.10, "pe_ratio": 11.6, "pb_ratio": 3.45, "ev_ebitda": None,
        "dividend_yield_pct": 7.6, "roe_pct": 31.2, "roic_pct": 29.8,
        "net_margin_pct": 61.0, "debt_ebitda": 0.0, "lpa": 1.30, "vpa": 4.38, "dpa_12m": 1.15,
    },
    {
        "symbol": "PSSA3.SA", "ticker": "PSSA3", "name": "Porto Seguro ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Seguros Brasil", "sector": "Seguros",
        "price": 38.20, "pe_ratio": 9.8, "pb_ratio": 1.92, "ev_ebitda": None,
        "dividend_yield_pct": 4.9, "roe_pct": 20.5, "roic_pct": 18.4,
        "net_margin_pct": 7.9, "debt_ebitda": 0.0, "lpa": 3.90, "vpa": 19.90, "dpa_12m": 1.87,
    },
    {
        "symbol": "WIZC3.SA", "ticker": "WIZC3", "name": "Wiz Co ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Seguros Brasil", "sector": "Seguros",
        "price": 6.45, "pe_ratio": 5.8, "pb_ratio": 1.75, "ev_ebitda": 2.9,
        "dividend_yield_pct": 8.1, "roe_pct": 31.0, "roic_pct": 24.5,
        "net_margin_pct": 18.4, "debt_ebitda": 0.6, "lpa": 1.11, "vpa": 3.69, "dpa_12m": 0.52,
    },

    # ==================== TRANSMISSÃO DE ENERGIA BRASIL ====================
    {
        "symbol": "TAEE11.SA", "ticker": "TAEE11", "name": "Taesa Unit",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Transmissão de Energia (BR)", "sector": "Transmissão Elétrica",
        "price": 35.60, "pe_ratio": 9.4, "pb_ratio": 1.75, "ev_ebitda": 8.9,
        "dividend_yield_pct": 9.1, "roe_pct": 18.7, "roic_pct": 11.8,
        "net_margin_pct": 44.2, "debt_ebitda": 3.8, "lpa": 3.79, "vpa": 20.34, "dpa_12m": 3.24,
    },
    {
        "symbol": "ISAE4.SA", "ticker": "ISAE4", "name": "ISA Energia Brasil PN (ex-TRPL4)",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Transmissão de Energia (BR)", "sector": "Transmissão Elétrica",
        "price": 24.30, "pe_ratio": 7.9, "pb_ratio": 0.88, "ev_ebitda": 7.6,
        "dividend_yield_pct": 8.6, "roe_pct": 11.4, "roic_pct": 9.6,
        "net_margin_pct": 38.5, "debt_ebitda": 2.9, "lpa": 3.08, "vpa": 27.61, "dpa_12m": 2.09,
    },
    {
        "symbol": "ALUP11.SA", "ticker": "ALUP11", "name": "Alupar Investimento Unit",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Transmissão de Energia (BR)", "sector": "Transmissão Elétrica",
        "price": 29.80, "pe_ratio": 11.2, "pb_ratio": 1.16, "ev_ebitda": 7.2,
        "dividend_yield_pct": 5.4, "roe_pct": 10.8, "roic_pct": 9.9,
        "net_margin_pct": 28.4, "debt_ebitda": 3.2, "lpa": 2.66, "vpa": 25.69, "dpa_12m": 1.61,
    },

    # ==================== GERAÇÃO & INTEGRADAS DE ENERGIA BRASIL ====================
    {
        "symbol": "EGIE3.SA", "ticker": "EGIE3", "name": "Engie Brasil Energia",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Geração & Integradas de Energia (BR)", "sector": "Utilidade Pública",
        "price": 43.10, "pe_ratio": 10.6, "pb_ratio": 2.90, "ev_ebitda": 7.4,
        "dividend_yield_pct": 7.9, "roe_pct": 26.8, "roic_pct": 15.2,
        "net_margin_pct": 29.5, "debt_ebitda": 2.4, "lpa": 4.07, "vpa": 14.86, "dpa_12m": 3.40,
    },
    {
        "symbol": "AXIA3.SA", "ticker": "AXIA3", "name": "Axia Energia ON (ex-ELET3)",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Geração & Integradas de Energia (BR)", "sector": "Utilidade Pública",
        "price": 41.20, "pe_ratio": 11.8, "pb_ratio": 0.82, "ev_ebitda": 6.8,
        "dividend_yield_pct": 3.6, "roe_pct": 7.5, "roic_pct": 7.9,
        "net_margin_pct": 21.4, "debt_ebitda": 2.1, "lpa": 3.49, "vpa": 50.24, "dpa_12m": 1.48,
    },
    {
        "symbol": "EQTL3.SA", "ticker": "EQTL3", "name": "Equatorial Energia ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Geração & Integradas de Energia (BR)", "sector": "Utilidade Pública",
        "price": 33.80, "pe_ratio": 13.4, "pb_ratio": 1.85, "ev_ebitda": 7.9,
        "dividend_yield_pct": 2.8, "roe_pct": 14.2, "roic_pct": 11.5,
        "net_margin_pct": 8.6, "debt_ebitda": 3.3, "lpa": 2.52, "vpa": 18.27, "dpa_12m": 0.95,
    },
    {
        "symbol": "CPFE3.SA", "ticker": "CPFE3", "name": "CPFL Energia ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Geração & Integradas de Energia (BR)", "sector": "Utilidade Pública",
        "price": 36.10, "pe_ratio": 7.6, "pb_ratio": 2.05, "ev_ebitda": 5.3,
        "dividend_yield_pct": 9.8, "roe_pct": 27.4, "roic_pct": 16.4,
        "net_margin_pct": 13.4, "debt_ebitda": 1.9, "lpa": 4.75, "vpa": 17.61, "dpa_12m": 3.54,
    },
    {
        "symbol": "CMIG4.SA", "ticker": "CMIG4", "name": "Cemig PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Geração & Integradas de Energia (BR)", "sector": "Utilidade Pública",
        "price": 11.45, "pe_ratio": 5.9, "pb_ratio": 1.18, "ev_ebitda": 4.8,
        "dividend_yield_pct": 11.2, "roe_pct": 20.8, "roic_pct": 14.1,
        "net_margin_pct": 14.8, "debt_ebitda": 1.4, "lpa": 1.94, "vpa": 9.70, "dpa_12m": 1.28,
    },

    # ==================== EXPLORAÇÃO & PRODUÇÃO DE PETRÓLEO (E&P BR) ====================
    {
        "symbol": "PETR4.SA", "ticker": "PETR4", "name": "Petrobras PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Petróleo & Gás (E&P Brasil)", "sector": "Petróleo e Gás",
        "price": 37.90, "pe_ratio": 4.8, "pb_ratio": 1.15, "ev_ebitda": 2.8,
        "dividend_yield_pct": 13.2, "roe_pct": 24.0, "roic_pct": 18.5,
        "net_margin_pct": 22.1, "debt_ebitda": 0.9, "lpa": 7.90, "vpa": 32.96, "dpa_12m": 5.00,
    },
    {
        "symbol": "PRIO3.SA", "ticker": "PRIO3", "name": "PRIO (PetroRio) ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Petróleo & Gás (E&P Brasil)", "sector": "Petróleo e Gás",
        "price": 44.60, "pe_ratio": 8.4, "pb_ratio": 2.20, "ev_ebitda": 5.1,
        "dividend_yield_pct": 0.0, "roe_pct": 26.8, "roic_pct": 21.4,
        "net_margin_pct": 38.5, "debt_ebitda": 1.1, "lpa": 5.31, "vpa": 20.27, "dpa_12m": 0.0,
    },
    {
        "symbol": "RECV3.SA", "ticker": "RECV3", "name": "PetroReconcavo ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Petróleo & Gás (E&P Brasil)", "sector": "Petróleo e Gás",
        "price": 17.80, "pe_ratio": 7.9, "pb_ratio": 1.12, "ev_ebitda": 4.1,
        "dividend_yield_pct": 8.2, "roe_pct": 14.5, "roic_pct": 13.2,
        "net_margin_pct": 22.8, "debt_ebitda": 0.7, "lpa": 2.25, "vpa": 15.89, "dpa_12m": 1.46,
    },
    {
        "symbol": "BRAV3.SA", "ticker": "BRAV3", "name": "Brava Energia ON (ex-RRRP3)",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Petróleo & Gás (E&P Brasil)", "sector": "Petróleo e Gás",
        "price": 21.40, "pe_ratio": 9.2, "pb_ratio": 0.85, "ev_ebitda": 3.8,
        "dividend_yield_pct": 0.0, "roe_pct": 9.6, "roic_pct": 10.2,
        "net_margin_pct": 12.4, "debt_ebitda": 2.3, "lpa": 2.33, "vpa": 25.18, "dpa_12m": 0.0,
    },

    # ==================== DISTRIBUIÇÃO DE COMBUSTÍVEIS (BR) ====================
    {
        "symbol": "UGPA3.SA", "ticker": "UGPA3", "name": "Ultrapar ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Distribuição de Combustíveis (BR)", "sector": "Distribuição",
        "price": 21.90, "pe_ratio": 9.8, "pb_ratio": 1.62, "ev_ebitda": 5.4,
        "dividend_yield_pct": 4.5, "roe_pct": 17.2, "roic_pct": 13.8,
        "net_margin_pct": 2.1, "debt_ebitda": 1.4, "lpa": 2.23, "vpa": 13.52, "dpa_12m": 0.99,
    },
    {
        "symbol": "VBBR3.SA", "ticker": "VBBR3", "name": "Vibra Energia ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Distribuição de Combustíveis (BR)", "sector": "Distribuição",
        "price": 22.80, "pe_ratio": 7.8, "pb_ratio": 1.48, "ev_ebitda": 5.1,
        "dividend_yield_pct": 6.4, "roe_pct": 19.8, "roic_pct": 14.5,
        "net_margin_pct": 2.2, "debt_ebitda": 1.8, "lpa": 2.92, "vpa": 15.41, "dpa_12m": 1.46,
    },
    {
        "symbol": "CSAN3.SA", "ticker": "CSAN3", "name": "Cosan S.A. ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Distribuição de Combustíveis (BR)", "sector": "Energia e Logística",
        "price": 11.40, "pe_ratio": 14.2, "pb_ratio": 1.05, "ev_ebitda": 6.2,
        "dividend_yield_pct": 3.8, "roe_pct": 8.1, "roic_pct": 9.2,
        "net_margin_pct": 3.4, "debt_ebitda": 2.9, "lpa": 0.80, "vpa": 10.86, "dpa_12m": 0.43,
    },

    # ==================== MINERAÇÃO (GLOBAL & BR) ====================
    {
        "symbol": "VALE3.SA", "ticker": "VALE3", "name": "Vale S.A.",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Mineração (Ferro & Metais)", "sector": "Mineração",
        "price": 61.50, "pe_ratio": 5.9, "pb_ratio": 1.28, "ev_ebitda": 3.9,
        "dividend_yield_pct": 8.6, "roe_pct": 21.3, "roic_pct": 19.8,
        "net_margin_pct": 24.5, "debt_ebitda": 0.8, "lpa": 10.42, "vpa": 48.05, "dpa_12m": 5.29,
    },
    {
        "symbol": "CMIN3.SA", "ticker": "CMIN3", "name": "CSN Mineração ON",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Mineração (Ferro & Metais)", "sector": "Mineração",
        "price": 5.85, "pe_ratio": 8.6, "pb_ratio": 2.75, "ev_ebitda": 4.6,
        "dividend_yield_pct": 10.4, "roe_pct": 31.8, "roic_pct": 26.2,
        "net_margin_pct": 21.6, "debt_ebitda": -0.3, "lpa": 0.68, "vpa": 2.13, "dpa_12m": 0.61,
    },
    {
        "symbol": "RIO", "ticker": "RIO", "name": "Rio Tinto Group ADR",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Mineração (Ferro & Metais)", "sector": "Mineração",
        "price": 63.40, "pe_ratio": 9.8, "pb_ratio": 1.85, "ev_ebitda": 4.9,
        "dividend_yield_pct": 6.4, "roe_pct": 19.4, "roic_pct": 16.5,
        "net_margin_pct": 20.1, "debt_ebitda": 0.3, "lpa": 6.47, "vpa": 34.27, "dpa_12m": 4.06,
    },
    {
        "symbol": "BHP", "ticker": "BHP", "name": "BHP Group Ltd ADR",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Mineração (Ferro & Metais)", "sector": "Mineração",
        "price": 52.80, "pe_ratio": 11.2, "pb_ratio": 2.95, "ev_ebitda": 5.4,
        "dividend_yield_pct": 5.5, "roe_pct": 27.1, "roic_pct": 21.8,
        "net_margin_pct": 23.4, "debt_ebitda": 0.4, "lpa": 4.71, "vpa": 17.90, "dpa_12m": 2.90,
    },

    # ==================== SIDERURGIA BRASIL ====================
    {
        "symbol": "GGBR4.SA", "ticker": "GGBR4", "name": "Gerdau PN",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Siderurgia Brasil", "sector": "Siderurgia",
        "price": 19.40, "pe_ratio": 7.4, "pb_ratio": 0.72, "ev_ebitda": 4.2,
        "dividend_yield_pct": 5.4, "roe_pct": 10.2, "roic_pct": 10.8,
        "net_margin_pct": 8.4, "debt_ebitda": 0.5, "lpa": 2.62, "vpa": 26.94, "dpa_12m": 1.05,
    },
    {
        "symbol": "USIM5.SA", "ticker": "USIM5", "name": "Usiminas PNA",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Siderurgia Brasil", "sector": "Siderurgia",
        "price": 6.20, "pe_ratio": 10.8, "pb_ratio": 0.34, "ev_ebitda": 4.9,
        "dividend_yield_pct": 2.4, "roe_pct": 4.5, "roic_pct": 5.2,
        "net_margin_pct": 3.4, "debt_ebitda": 1.1, "lpa": 0.57, "vpa": 18.24, "dpa_12m": 0.15,
    },
    {
        "symbol": "CSNA3.SA", "ticker": "CSNA3", "name": "CSN (Cia Siderúrgica Nacional)",
        "market": "B3", "asset_class": "acoes_br", "currency": "BRL",
        "peer_group": "Siderurgia Brasil", "sector": "Siderurgia",
        "price": 10.90, "pe_ratio": 12.1, "pb_ratio": 0.92, "ev_ebitda": 5.4,
        "dividend_yield_pct": 7.2, "roe_pct": 7.8, "roic_pct": 9.4,
        "net_margin_pct": 4.1, "debt_ebitda": 3.2, "lpa": 0.90, "vpa": 11.85, "dpa_12m": 0.78,
    },

    # ==================== FIIs LOGÍSTICA ====================
    {
        "symbol": "HGLG11.SA", "ticker": "HGLG11", "name": "Pátria Log (CSHG Logística)",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Logística", "sector": "Logística",
        "price": 159.80, "pe_ratio": None, "pb_ratio": 1.01, "ev_ebitda": None,
        "dividend_yield_pct": 8.6, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 158.20, "dpa_12m": 13.74,
    },
    {
        "symbol": "BTLG11.SA", "ticker": "BTLG11", "name": "BTG Pactual Logística",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Logística", "sector": "Logística",
        "price": 99.40, "pe_ratio": None, "pb_ratio": 0.96, "ev_ebitda": None,
        "dividend_yield_pct": 9.3, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 103.54, "dpa_12m": 9.24,
    },
    {
        "symbol": "XPLG11.SA", "ticker": "XPLG11", "name": "XP Log FII",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Logística", "sector": "Logística",
        "price": 101.20, "pe_ratio": None, "pb_ratio": 0.91, "ev_ebitda": None,
        "dividend_yield_pct": 9.4, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 111.20, "dpa_12m": 9.51,
    },
    {
        "symbol": "LVBI11.SA", "ticker": "LVBI11", "name": "VBI Logístico FII",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Logística", "sector": "Logística",
        "price": 104.50, "pe_ratio": None, "pb_ratio": 0.90, "ev_ebitda": None,
        "dividend_yield_pct": 9.6, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 116.10, "dpa_12m": 10.03,
    },
    {
        "symbol": "BRCO11.SA", "ticker": "BRCO11", "name": "Bresco Logística FII",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Logística", "sector": "Logística",
        "price": 111.80, "pe_ratio": None, "pb_ratio": 0.94, "ev_ebitda": None,
        "dividend_yield_pct": 9.1, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 118.94, "dpa_12m": 10.17,
    },

    # ==================== FIIs PAPEL (CRI) ====================
    {
        "symbol": "KNCR11.SA", "ticker": "KNCR11", "name": "Kinea Rendimentos Imobiliários",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Papel (CRI)", "sector": "Papel (CRI)",
        "price": 104.20, "pe_ratio": None, "pb_ratio": 1.02, "ev_ebitda": None,
        "dividend_yield_pct": 11.8, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 102.15, "dpa_12m": 12.30,
    },
    {
        "symbol": "KNIP11.SA", "ticker": "KNIP11", "name": "Kinea Índices de Preços",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Papel (CRI)", "sector": "Papel (IPCA)",
        "price": 93.80, "pe_ratio": None, "pb_ratio": 0.97, "ev_ebitda": None,
        "dividend_yield_pct": 10.9, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 96.70, "dpa_12m": 10.22,
    },
    {
        "symbol": "MXRF11.SA", "ticker": "MXRF11", "name": "Maxi Renda FII",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Papel (CRI)", "sector": "Papel (CRI)",
        "price": 9.85, "pe_ratio": None, "pb_ratio": 1.01, "ev_ebitda": None,
        "dividend_yield_pct": 11.9, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 9.75, "dpa_12m": 1.17,
    },
    {
        "symbol": "CPTS11.SA", "ticker": "CPTS11", "name": "Capitânia Securities II",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Papel (CRI)", "sector": "Papel (IPCA)",
        "price": 7.95, "pe_ratio": None, "pb_ratio": 0.90, "ev_ebitda": None,
        "dividend_yield_pct": 11.6, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 8.83, "dpa_12m": 0.92,
    },
    {
        "symbol": "RBRR11.SA", "ticker": "RBRR11", "name": "RBR Rendimento High Grade",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Papel (CRI)", "sector": "Papel (CRI)",
        "price": 88.40, "pe_ratio": None, "pb_ratio": 0.95, "ev_ebitda": None,
        "dividend_yield_pct": 11.2, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 93.05, "dpa_12m": 9.90,
    },

    # ==================== FIIs SHOPPINGS ====================
    {
        "symbol": "XPML11.SA", "ticker": "XPML11", "name": "XP Malls FII",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Shoppings", "sector": "Shoppings",
        "price": 106.50, "pe_ratio": None, "pb_ratio": 0.94, "ev_ebitda": None,
        "dividend_yield_pct": 10.2, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 113.30, "dpa_12m": 10.86,
    },
    {
        "symbol": "VISC11.SA", "ticker": "VISC11", "name": "Vinci Shopping Centers",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Shoppings", "sector": "Shoppings",
        "price": 109.20, "pe_ratio": None, "pb_ratio": 0.87, "ev_ebitda": None,
        "dividend_yield_pct": 9.7, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 125.50, "dpa_12m": 10.59,
    },
    {
        "symbol": "HGBS11.SA", "ticker": "HGBS11", "name": "Hedge Brasil Shopping",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Shoppings", "sector": "Shoppings",
        "price": 204.50, "pe_ratio": None, "pb_ratio": 0.91, "ev_ebitda": None,
        "dividend_yield_pct": 9.5, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 224.70, "dpa_12m": 19.43,
    },
    {
        "symbol": "MALL11.SA", "ticker": "MALL11", "name": "Malls Brasil Plural",
        "market": "B3", "asset_class": "fiis", "currency": "BRL",
        "peer_group": "FIIs Shoppings", "sector": "Shoppings",
        "price": 108.40, "pe_ratio": None, "pb_ratio": 0.92, "ev_ebitda": None,
        "dividend_yield_pct": 9.6, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": 117.83, "dpa_12m": 10.41,
    },

    # ==================== BIG TECH & CLOUD (EUA) ====================
    {
        "symbol": "AAPL", "ticker": "AAPL", "name": "Apple Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Big Tech & Cloud (EUA)", "sector": "Tecnologia",
        "price": 236.50, "pe_ratio": 33.4, "pb_ratio": 48.20, "ev_ebitda": 25.8,
        "dividend_yield_pct": 0.4, "roe_pct": 145.0, "roic_pct": 54.0,
        "net_margin_pct": 26.4, "debt_ebitda": 0.4, "lpa": 7.08, "vpa": 4.91, "dpa_12m": 1.00,
    },
    {
        "symbol": "MSFT", "ticker": "MSFT", "name": "Microsoft Corp.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Big Tech & Cloud (EUA)", "sector": "Tecnologia",
        "price": 442.80, "pe_ratio": 34.1, "pb_ratio": 11.40, "ev_ebitda": 23.2,
        "dividend_yield_pct": 0.7, "roe_pct": 36.2, "roic_pct": 29.4,
        "net_margin_pct": 35.8, "debt_ebitda": -0.2, "lpa": 12.98, "vpa": 38.84, "dpa_12m": 3.12,
    },
    {
        "symbol": "GOOGL", "ticker": "GOOGL", "name": "Alphabet Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Big Tech & Cloud (EUA)", "sector": "Tecnologia",
        "price": 192.30, "pe_ratio": 24.2, "pb_ratio": 7.40, "ev_ebitda": 16.4,
        "dividend_yield_pct": 0.4, "roe_pct": 31.8, "roic_pct": 28.1,
        "net_margin_pct": 27.6, "debt_ebitda": -0.7, "lpa": 7.95, "vpa": 25.99, "dpa_12m": 0.80,
    },
    {
        "symbol": "AMZN", "ticker": "AMZN", "name": "Amazon.com Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Big Tech & Cloud (EUA)", "sector": "Tecnologia / Cloud",
        "price": 224.60, "pe_ratio": 41.8, "pb_ratio": 8.90, "ev_ebitda": 18.9,
        "dividend_yield_pct": 0.0, "roe_pct": 22.8, "roic_pct": 16.5,
        "net_margin_pct": 8.4, "debt_ebitda": 0.2, "lpa": 5.37, "vpa": 25.24, "dpa_12m": 0.0,
    },
    {
        "symbol": "META", "ticker": "META", "name": "Meta Platforms Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Big Tech & Cloud (EUA)", "sector": "Tecnologia",
        "price": 612.00, "pe_ratio": 27.5, "pb_ratio": 9.40, "ev_ebitda": 17.6,
        "dividend_yield_pct": 0.3, "roe_pct": 36.1, "roic_pct": 31.2,
        "net_margin_pct": 35.4, "debt_ebitda": -0.5, "lpa": 22.25, "vpa": 65.11, "dpa_12m": 2.00,
    },

    # ==================== SEMICONDUTORES & IA (GLOBAL) ====================
    {
        "symbol": "NVDA", "ticker": "NVDA", "name": "NVIDIA Corp.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Semicondutores & IA", "sector": "Semicondutores",
        "price": 138.40, "pe_ratio": 46.2, "pb_ratio": 42.50, "ev_ebitda": 38.5,
        "dividend_yield_pct": 0.03, "roe_pct": 115.0, "roic_pct": 78.0,
        "net_margin_pct": 55.6, "debt_ebitda": -0.4, "lpa": 3.00, "vpa": 3.26, "dpa_12m": 0.04,
    },
    {
        "symbol": "AVGO", "ticker": "AVGO", "name": "Broadcom Inc.",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Semicondutores & IA", "sector": "Semicondutores",
        "price": 228.50, "pe_ratio": 38.5, "pb_ratio": 14.80, "ev_ebitda": 29.4,
        "dividend_yield_pct": 1.1, "roe_pct": 36.4, "roic_pct": 24.5,
        "net_margin_pct": 31.2, "debt_ebitda": 1.8, "lpa": 5.94, "vpa": 15.44, "dpa_12m": 2.51,
    },
    {
        "symbol": "AMD", "ticker": "AMD", "name": "Advanced Micro Devices",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Semicondutores & IA", "sector": "Semicondutores",
        "price": 134.20, "pe_ratio": 35.8, "pb_ratio": 3.85, "ev_ebitda": 27.2,
        "dividend_yield_pct": 0.0, "roe_pct": 11.2, "roic_pct": 12.8,
        "net_margin_pct": 18.4, "debt_ebitda": -0.5, "lpa": 3.75, "vpa": 34.86, "dpa_12m": 0.0,
    },
    {
        "symbol": "TSM", "ticker": "TSM", "name": "Taiwan Semiconductor (TSMC)",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "Semicondutores & IA", "sector": "Semicondutores",
        "price": 196.80, "pe_ratio": 28.4, "pb_ratio": 7.60, "ev_ebitda": 15.6,
        "dividend_yield_pct": 1.3, "roe_pct": 28.9, "roic_pct": 24.2,
        "net_margin_pct": 40.2, "debt_ebitda": -0.7, "lpa": 6.93, "vpa": 25.89, "dpa_12m": 2.56,
    },

    # ==================== ETFs GLOBAIS / EUA ====================
    {
        "symbol": "VOO", "ticker": "VOO", "name": "Vanguard S&P 500 ETF",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "ETFs Core Globais & EUA", "sector": "ETF Índice EUA",
        "price": 542.50, "pe_ratio": 24.5, "pb_ratio": 4.60, "ev_ebitda": None,
        "dividend_yield_pct": 1.3, "roe_pct": 21.0, "roic_pct": None,
        "net_margin_pct": 13.5, "debt_ebitda": None, "lpa": 22.14, "vpa": 117.93, "dpa_12m": 7.05,
    },
    {
        "symbol": "SCHD", "ticker": "SCHD", "name": "Schwab U.S. Dividend Equity ETF",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "ETFs Core Globais & EUA", "sector": "ETF Dividendos EUA",
        "price": 28.90, "pe_ratio": 16.2, "pb_ratio": 3.10, "ev_ebitda": None,
        "dividend_yield_pct": 3.6, "roe_pct": 24.5, "roic_pct": None,
        "net_margin_pct": 15.8, "debt_ebitda": None, "lpa": 1.78, "vpa": 9.32, "dpa_12m": 1.04,
    },
    {
        "symbol": "VT", "ticker": "VT", "name": "Vanguard Total World Stock ETF",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "ETFs Core Globais & EUA", "sector": "ETF Global",
        "price": 122.30, "pe_ratio": 20.1, "pb_ratio": 3.00, "ev_ebitda": None,
        "dividend_yield_pct": 1.9, "roe_pct": 16.8, "roic_pct": None,
        "net_margin_pct": 11.4, "debt_ebitda": None, "lpa": 6.08, "vpa": 40.77, "dpa_12m": 2.32,
    },
    {
        "symbol": "QQQM", "ticker": "QQQM", "name": "Invesco NASDAQ 100 ETF",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "ETFs Core Globais & EUA", "sector": "ETF Tecnologia EUA",
        "price": 212.40, "pe_ratio": 31.8, "pb_ratio": 7.50, "ev_ebitda": None,
        "dividend_yield_pct": 0.6, "roe_pct": 28.4, "roic_pct": None,
        "net_margin_pct": 21.0, "debt_ebitda": None, "lpa": 6.68, "vpa": 28.32, "dpa_12m": 1.27,
    },
    {
        "symbol": "VTI", "ticker": "VTI", "name": "Vanguard Total Stock Market ETF",
        "market": "EUA", "asset_class": "internacional", "currency": "USD",
        "peer_group": "ETFs Core Globais & EUA", "sector": "ETF Mercado Total EUA",
        "price": 292.10, "pe_ratio": 23.8, "pb_ratio": 4.20, "ev_ebitda": None,
        "dividend_yield_pct": 1.3, "roe_pct": 19.6, "roic_pct": None,
        "net_margin_pct": 12.8, "debt_ebitda": None, "lpa": 12.27, "vpa": 69.55, "dpa_12m": 3.80,
    },

    # ==================== CRIPTOATIVOS ====================
    {
        "symbol": "BTC-USD", "ticker": "BTC", "name": "Bitcoin",
        "market": "CRIPTO", "asset_class": "cripto", "currency": "USD",
        "peer_group": "Criptoativos Layer 1", "sector": "Criptoativo",
        "price": 94500.00, "pe_ratio": None, "pb_ratio": None, "ev_ebitda": None,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": None, "dpa_12m": 0.0,
    },
    {
        "symbol": "ETH-USD", "ticker": "ETH", "name": "Ethereum",
        "market": "CRIPTO", "asset_class": "cripto", "currency": "USD",
        "peer_group": "Criptoativos Layer 1", "sector": "Smart Contracts",
        "price": 3450.00, "pe_ratio": None, "pb_ratio": None, "ev_ebitda": None,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": None, "dpa_12m": 0.0,
    },
    {
        "symbol": "SOL-USD", "ticker": "SOL", "name": "Solana",
        "market": "CRIPTO", "asset_class": "cripto", "currency": "USD",
        "peer_group": "Criptoativos Layer 1", "sector": "Smart Contracts",
        "price": 212.00, "pe_ratio": None, "pb_ratio": None, "ev_ebitda": None,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": None, "dpa_12m": 0.0,
    },
    {
        "symbol": "LINK-USD", "ticker": "LINK", "name": "Chainlink",
        "market": "CRIPTO", "asset_class": "cripto", "currency": "USD",
        "peer_group": "Criptoativos Layer 1", "sector": "Oráculos / Infra",
        "price": 24.80, "pe_ratio": None, "pb_ratio": None, "ev_ebitda": None,
        "dividend_yield_pct": 0.0, "roe_pct": None, "roic_pct": None,
        "net_margin_pct": None, "debt_ebitda": None, "lpa": None, "vpa": None, "dpa_12m": 0.0,
    },
]


def find_market_entry(symbol: str) -> dict | None:
    resolved = resolve_ticker_alias(symbol)
    resolved = EQUIVALENT_UNIVERSE_MAP.get(resolved, resolved)
    clean = resolved.replace(".SA", "").replace("-USD", "")
    for row in MARKET_UNIVERSE:
        if row["symbol"].upper() == resolved or row["ticker"].upper() == clean:
            return row
    return None
