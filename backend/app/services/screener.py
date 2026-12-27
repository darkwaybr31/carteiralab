from datetime import date, datetime, timezone
import math
import httpx
from sqlalchemy.orm import Session

from app.models import ASSET_CLASSES, Asset, CvmStatementCache, SplitEvent, StudyChecklist
from app.schemas import (
    FundamentalPillars,
    ScreenerItem,
    StudyChecklistItemOut,
    StudyChecklistUpdate,
    TickerLookupRequest,
    TickerLookupResponse,
    ValuationModelResult,
    ValuationRequest,
    ValuationResponse,
)
from app.services.cvm_data import get_cached_cvm_fiis_map
from app.services.fundamental_pro import (
    compute_dcf_sensitivity_matrix,
    compute_reverse_dcf,
)
from app.services.market_data import HEADERS, infer_yahoo_symbol
from app.services.portfolio import build_portfolio_summary


# The catalog prices below match early January 2025 (e.g. BTC 94,500; VOO 542.50); per-share figures are of that date
CATALOG_DATE = date(2025, 1, 1)
SHARES_PER_UNIT = {"TAEE11": 3, "SANB11": 2, "KLBN11": 5, "BPAC11": 3}

# Curated fundamentalist study universe across the 5 asset classes
SCREENER_UNIVERSE: list[dict] = [
    # Ações BR
    {
        "ticker": "WEGE3",
        "name": "WEG S.A.",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Bens Industriais",
        "price": 52.40,
        "pe_ratio": 34.2,
        "pb_ratio": 10.8,
        "ev_ebitda": 25.4,
        "lpa": 1.53,
        "vpa": 4.85,
        "dpa_12m": 0.84,
        "dividend_yield_pct": 1.6,
        "payout_pct": 54.0,
        "roe_pct": 31.5,
        "roic_pct": 36.2,
        "net_margin_pct": 16.4,
        "ebitda_margin_pct": 22.1,
        "debt_ebitda": -0.4,
        "current_liquidity": 2.15,
        "revenue_cagr_5y_pct": 21.8,
        "earnings_cagr_5y_pct": 28.4,
        "strengths": [
            "ROIC consistentemente acima de 30% com vantagem competitiva global",
            "Caixa líquido (dívida líquida negativa) e forte geração de caixa",
            "Receita diversificada em dólar e exposta à transição energética",
        ],
        "risks": [
            "Múltiplo P/L elevado exige manutenção de crescimento forte",
            "Sensível à desaceleração industrial global e variação cambial",
        ],
        "summary": "Compounding global, caixa líquido e alta rentabilidade sobre o capital (ROIC > 30%).",
    },
    {
        "ticker": "ITUB4",
        "name": "Itaú Unibanco PN",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Financeiro",
        "price": 36.90,
        "pe_ratio": 8.7,
        "pb_ratio": 1.85,
        "ev_ebitda": None,
        "lpa": 4.24,
        "vpa": 19.95,
        "dpa_12m": 2.73,
        "dividend_yield_pct": 7.4,
        "payout_pct": 64.0,
        "roe_pct": 22.1,
        "roic_pct": None,
        "net_margin_pct": 21.8,
        "ebitda_margin_pct": None,
        "debt_ebitda": None,
        "current_liquidity": None,
        "revenue_cagr_5y_pct": 11.5,
        "earnings_cagr_5y_pct": 13.8,
        "strengths": [
            "Maior rentabilidade entre os grandes bancos privados (ROE > 21%)",
            "Índices de inadimplência controlados e índice de Basileia robusto",
            "Forte histórico de dividendos extraordinários e disciplina de capital",
        ],
        "risks": [
            "Competição de bancos digitais e pressão regulatória em tarifas",
            "Ciclo de crédito sensível a juros altos e atividade doméstica",
        ],
        "summary": "Líder em eficiência bancária no Brasil com retorno sobre patrimônio consistente acima de 20%.",
    },
    {
        "ticker": "BBAS3",
        "name": "Banco do Brasil ON",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Financeiro",
        "price": 27.80,
        "pe_ratio": 4.5,
        "pb_ratio": 0.88,
        "ev_ebitda": None,
        "lpa": 6.18,
        "vpa": 31.59,
        "dpa_12m": 2.72,
        "dividend_yield_pct": 9.8,
        "payout_pct": 44.0,
        "roe_pct": 20.4,
        "roic_pct": None,
        "net_margin_pct": 19.2,
        "ebitda_margin_pct": None,
        "debt_ebitda": None,
        "current_liquidity": None,
        "revenue_cagr_5y_pct": 14.2,
        "earnings_cagr_5y_pct": 18.6,
        "strengths": [
            "Negociado abaixo do valor patrimonial (P/VP < 1) com ROE de 20%",
            "Liderança absoluta no crédito rural e consignado com baixo risco histórico",
            "Dividend yield elevado mantendo payout conservador (~45%)",
        ],
        "risks": [
            "Risco de interferência política por controle estatal",
            "Aumento pontual de inadimplência no agronegócio em ciclos adversos",
        ],
        "summary": "Forte exposição ao agronegócio, múltiplos descontados (P/VP < 1) e alto fluxo de dividendos.",
    },
    {
        "ticker": "EGIE3",
        "name": "Engie Brasil Energia",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Utilidade Pública",
        "price": 43.10,
        "pe_ratio": 10.6,
        "pb_ratio": 2.9,
        "ev_ebitda": 7.4,
        "lpa": 4.07,
        "vpa": 14.86,
        "dpa_12m": 3.40,
        "dividend_yield_pct": 7.9,
        "payout_pct": 83.0,
        "roe_pct": 26.8,
        "roic_pct": 15.2,
        "net_margin_pct": 29.5,
        "ebitda_margin_pct": 63.4,
        "debt_ebitda": 2.4,
        "current_liquidity": 1.38,
        "revenue_cagr_5y_pct": 9.4,
        "earnings_cagr_5y_pct": 11.2,
        "strengths": [
            "Matriz 100% renovável e expansão em transmissão de energia",
            "Contratos de longo prazo indexados ao IPCA garantem fluxo previsível",
            "Excelente governança (Novo Mercado) e histórico de dividendos",
        ],
        "risks": [
            "Capex intensivo em renováveis eleva alavancagem temporariamente",
            "Risco hidrológico (GSF) e cortes de geração eólica/solar (curtailment)",
        ],
        "summary": "Matriz 100% renovável, receitas reajustadas pela inflação e forte previsibilidade de caixa.",
    },
    {
        "ticker": "TAEE11",
        "name": "Taesa Unit",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Utilidade Pública",
        "price": 35.60,
        "pe_ratio": 9.4,
        "pb_ratio": 1.75,
        "ev_ebitda": 8.9,
        "lpa": 3.79,
        "vpa": 20.34,
        "dpa_12m": 3.24,
        "dividend_yield_pct": 9.1,
        "payout_pct": 85.0,
        "roe_pct": 18.7,
        "roic_pct": 11.8,
        "net_margin_pct": 44.2,
        "ebitda_margin_pct": 81.5,
        "debt_ebitda": 3.8,
        "current_liquidity": 1.65,
        "revenue_cagr_5y_pct": 7.2,
        "earnings_cagr_5y_pct": 5.4,
        "strengths": [
            "Margem EBITDA superior a 80% com receita por disponibilidade (RAP)",
            "Proteção inflacionária (IGP-M/IPCA) e alta recorrência de proventos",
        ],
        "risks": [
            "Alavancagem acima de 3,5x Dívida Líq./EBITDA limita novos projetos",
            "Vencimento de concessões antigas a partir de 2030 exige reposição de RAP",
        ],
        "summary": "Transmissora pura com contratos de longo prazo; monitorar alavancagem e vencimento de concessões.",
    },
    {
        "ticker": "VALE3",
        "name": "Vale S.A.",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Mineração / Commodities",
        "price": 61.50,
        "pe_ratio": 5.9,
        "pb_ratio": 1.28,
        "ev_ebitda": 3.9,
        "lpa": 10.42,
        "vpa": 48.05,
        "dpa_12m": 5.29,
        "dividend_yield_pct": 8.6,
        "payout_pct": 51.0,
        "roe_pct": 21.3,
        "roic_pct": 19.8,
        "net_margin_pct": 24.5,
        "ebitda_margin_pct": 43.2,
        "debt_ebitda": 0.8,
        "current_liquidity": 1.42,
        "revenue_cagr_5y_pct": 8.1,
        "earnings_cagr_5y_pct": 10.5,
        "strengths": [
            "Minério de ferro de altíssima qualidade (Carajás) com baixo custo caixa",
            "Receita 100% dolarizada com EV/EBITDA historicamente descontado",
            "Baixa alavancagem e programas frequentes de recompra de ações",
        ],
        "risks": [
            "Forte dependência da demanda de aço e setor imobiliário da China",
            "Volatilidade do minério de ferro e passivos socioambientais",
        ],
        "summary": "Receita em dólar e baixo custo de extração; cíclica e sensível à demanda de aço na China.",
    },
    {
        "ticker": "BBSE3",
        "name": "BB Seguridade ON",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Seguros",
        "price": 36.40,
        "pe_ratio": 9.1,
        "pb_ratio": 6.4,
        "ev_ebitda": None,
        "lpa": 4.00,
        "vpa": 5.69,
        "dpa_12m": 3.42,
        "dividend_yield_pct": 9.4,
        "payout_pct": 85.0,
        "roe_pct": 72.0,
        "roic_pct": 64.0,
        "net_margin_pct": 68.5,
        "ebitda_margin_pct": None,
        "debt_ebitda": 0.0,
        "current_liquidity": 2.40,
        "revenue_cagr_5y_pct": 12.6,
        "earnings_cagr_5y_pct": 14.9,
        "strengths": [
            "Modelo asset-light com ROE excepcional (> 60%) e dívida zero",
            "Beneficiada por Selic alta via resultado financeiro das reservas técnicas",
            "Distribuição recorrente de mais de 80% do lucro em dividendos",
        ],
        "risks": [
            "Dependência do contrato de balcão com o Banco do Brasil (renovação em 2033)",
            "Sinistralidade agrícola sujeita a eventos climáticos extremos",
        ],
        "summary": "Modelo asset-light com payout elevado e excelente geração de caixa beneficiada por juros altos.",
    },
    {
        "ticker": "PETR4",
        "name": "Petrobras PN",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Petróleo e Gás",
        "price": 37.90,
        "pe_ratio": 4.8,
        "pb_ratio": 1.15,
        "ev_ebitda": 2.8,
        "lpa": 7.90,
        "vpa": 32.96,
        "dpa_12m": 5.00,
        "dividend_yield_pct": 13.2,
        "payout_pct": 63.0,
        "roe_pct": 24.0,
        "roic_pct": 18.5,
        "net_margin_pct": 22.1,
        "ebitda_margin_pct": 51.0,
        "debt_ebitda": 0.9,
        "current_liquidity": 1.12,
        "revenue_cagr_5y_pct": 13.4,
        "earnings_cagr_5y_pct": 16.0,
        "strengths": [
            "Lifting cost baixíssimo no Pré-Sal gera fluxo de caixa livre expressivo",
            "EV/EBITDA abaixo de 3x e dividend yield de dois dígitos",
        ],
        "risks": [
            "Risco de alocação de capital e política de preços sob controle estatal",
            "Exposição direta à cotação internacional do petróleo Brent",
        ],
        "summary": "Pré-sal altamente produtivo e dividend yield elevado; requer atenção ao risco de governança estatal.",
    },
    {
        "ticker": "SANB11",
        "name": "Santander Brasil Unit",
        "asset_class": "acoes_br",
        "currency": "BRL",
        "sector": "Financeiro",
        "price": 29.20,
        "pe_ratio": 8.4,
        "pb_ratio": 1.18,
        "ev_ebitda": None,
        "lpa": 3.48,
        "vpa": 24.75,
        "dpa_12m": 2.04,
        "dividend_yield_pct": 7.0,
        "payout_pct": 58.0,
        "roe_pct": 15.6,
        "roic_pct": None,
        "net_margin_pct": 16.8,
        "ebitda_margin_pct": None,
        "debt_ebitda": None,
        "current_liquidity": None,
        "revenue_cagr_5y_pct": 7.8,
        "earnings_cagr_5y_pct": 5.1,
        "strengths": [
            "Recuperação gradual de ROE com maior seletividade na concessão de crédito",
            "P/VP próximo de 1,1x e pagamentos frequentes de JCP",
        ],
        "risks": [
            "ROE ainda abaixo de Itaú e BB; maior sensibilidade a juros altos na margem com mercado",
        ],
        "summary": "Banco privado em recuperação de rentabilidade com múltiplos moderados e proventos trimestrais.",
    },
    # FIIs
    {
        "ticker": "HGLG11",
        "name": "Pátria Log (CSHG Logística)",
        "asset_class": "fiis",
        "currency": "BRL",
        "sector": "Logística",
        "price": 159.80,
        "pb_ratio": 1.01,
        "vpa": 158.20,
        "dpa_12m": 13.74,
        "dividend_yield_pct": 8.6,
        "vacancy_pct": 6.4,
        "admin_fee_pct": 0.60,
        "properties_count": 26,
        "strengths": [
            "26 ativos logísticos estratégicos com inquilinos AAA (Mercado Livre, Ambev, Volkswagen)",
            "Liquidez diária elevada e histórico consistente de rendimentos mensais",
        ],
        "risks": [
            "Emissões abaixo do VP ou aumento temporário de vacância em novas entregas",
        ],
        "summary": "Portfólio logístico de alto padrão com inquilinos de primeira linha e histórico sólido.",
    },
    {
        "ticker": "KNCR11",
        "name": "Kinea Rendimentos Imobiliários",
        "asset_class": "fiis",
        "currency": "BRL",
        "sector": "Papel (CRI)",
        "price": 104.20,
        "pb_ratio": 1.02,
        "vpa": 102.15,
        "dpa_12m": 12.30,
        "dividend_yield_pct": 11.8,
        "vacancy_pct": 0.0,
        "admin_fee_pct": 1.08,
        "properties_count": 78,
        "strengths": [
            "Carteira pulverizada de CRIs high grade indexados ao CDI sob gestão Kinea",
            "Inadimplência historicamente próxima de zero e ótima defesa com Selic alta",
        ],
        "risks": [
            "Rendimentos caem proporcionalmente em ciclos de corte da Selic",
        ],
        "summary": "CRIs high grade indexados ao CDI com gestão Kinea; ótima defesa em cenários de Selic alta.",
    },
    {
        "ticker": "XPML11",
        "name": "XP Malls FII",
        "asset_class": "fiis",
        "currency": "BRL",
        "sector": "Shoppings",
        "price": 106.50,
        "pb_ratio": 0.94,
        "vpa": 113.30,
        "dpa_12m": 10.86,
        "dividend_yield_pct": 10.2,
        "vacancy_pct": 4.2,
        "admin_fee_pct": 0.75,
        "properties_count": 21,
        "strengths": [
            "Participação em 21 shoppings dominantes voltados às classes A/B",
            "Negociando com desconto sobre o valor patrimonial (P/VP < 0,95)",
        ],
        "risks": [
            "Obrigações por aquisições parceladas exigem gestão atenta de caixa",
        ],
        "summary": "Participação em shoppings dominantes de alta renda com receitas atreladas ao varejo.",
    },
    {
        "ticker": "BTLG11",
        "name": "BTG Pactual Logística",
        "asset_class": "fiis",
        "currency": "BRL",
        "sector": "Logística",
        "price": 99.40,
        "pb_ratio": 0.96,
        "vpa": 103.54,
        "dpa_12m": 9.24,
        "dividend_yield_pct": 9.3,
        "vacancy_pct": 2.1,
        "admin_fee_pct": 0.90,
        "properties_count": 32,
        "strengths": [
            "Vacância física mínima (~2%) com forte concentração no raio 30km de SP",
            "Reciclagem ativa gera ganhos de capital recorrentes aos cotistas",
        ],
        "risks": [
            "Competição por novos galpões no eixo SP pode pressionar cap rates",
        ],
        "summary": "Foco em raio 30km de São Paulo, reciclagem ativa de portfólio e baixa vacância.",
    },
    {
        "ticker": "KNIP11",
        "name": "Kinea Índices de Preços",
        "asset_class": "fiis",
        "currency": "BRL",
        "sector": "Papel (IPCA)",
        "price": 93.80,
        "pb_ratio": 0.97,
        "vpa": 96.70,
        "dpa_12m": 10.22,
        "dividend_yield_pct": 10.9,
        "vacancy_pct": 0.0,
        "admin_fee_pct": 1.00,
        "properties_count": 85,
        "strengths": [
            "Proteção contra inflação (IPCA + spread) com devedores corporativos sólidos",
            "Negociado com leve desconto patrimonial (P/VP < 1)",
        ],
        "risks": [
            "Meses de deflação reduzem temporariamente a distribuição mensal",
        ],
        "summary": "Carteira pulverizada de CRIs indexados ao IPCA com alto grau de crédito.",
    },
    # Internacional
    {
        "ticker": "VOO",
        "name": "Vanguard S&P 500 ETF",
        "asset_class": "internacional",
        "currency": "USD",
        "sector": "ETF Índice EUA",
        "price": 542.50,
        "pe_ratio": 24.5,
        "pb_ratio": 4.6,
        "lpa": 22.14,
        "vpa": 117.93,
        "dpa_12m": 7.05,
        "dividend_yield_pct": 1.3,
        "roe_pct": 21.0,
        "net_margin_pct": 13.5,
        "admin_fee_pct": 0.03,
        "revenue_cagr_5y_pct": 8.9,
        "earnings_cagr_5y_pct": 11.4,
        "strengths": [
            "Taxa de administração ultrabaixa (0,03% a.a.) e liquidez institucional",
            "Autorrebalanceamento automático nas 500 maiores empresas dos EUA",
        ],
        "risks": [
            "Concentração crescente nas top 10 empresas de tecnologia (Magnificent 7)",
            "Múltiplo P/L acima da média histórica de 20 anos (~18x)",
        ],
        "summary": "Base global de baixo custo (0,03% a.a.) nas 500 maiores empresas dos EUA.",
    },
    {
        "ticker": "SCHD",
        "name": "Schwab U.S. Dividend Equity ETF",
        "asset_class": "internacional",
        "currency": "USD",
        "sector": "ETF Dividendos EUA",
        "price": 28.90,
        "pe_ratio": 16.2,
        "pb_ratio": 3.1,
        "lpa": 1.78,
        "vpa": 9.32,
        "dpa_12m": 1.04,
        "dividend_yield_pct": 3.6,
        "roe_pct": 24.5,
        "net_margin_pct": 15.8,
        "admin_fee_pct": 0.06,
        "revenue_cagr_5y_pct": 6.4,
        "earnings_cagr_5y_pct": 9.1,
        "strengths": [
            "Metodologia filtra 100 pagadoras consistentes com forte fluxo de caixa e ROE",
            "Valuation mais defensivo (P/L ~16x) e menor peso em big techs",
        ],
        "risks": [
            "Pode ficar atrás do S&P 500 em mercados fortemente liderados por crescimento/IA",
        ],
        "summary": "100 empresas americanas com histórico consistente de dividendos crescentes e fluxo de caixa.",
    },
    {
        "ticker": "VT",
        "name": "Vanguard Total World Stock ETF",
        "asset_class": "internacional",
        "currency": "USD",
        "sector": "ETF Global",
        "price": 122.30,
        "pe_ratio": 20.1,
        "pb_ratio": 3.0,
        "lpa": 6.08,
        "vpa": 40.77,
        "dpa_12m": 2.32,
        "dividend_yield_pct": 1.9,
        "roe_pct": 16.8,
        "net_margin_pct": 11.4,
        "admin_fee_pct": 0.07,
        "revenue_cagr_5y_pct": 7.1,
        "earnings_cagr_5y_pct": 8.8,
        "strengths": [
            "Mais de 9.500 empresas em EUA, Europa, Japão e emergentes em um único ETF",
            "Elimina risco de apostar em um único país no longo prazo",
        ],
        "risks": [
            "Exposição a regiões de menor crescimento econômico dilui retorno frente ao S&P 500",
        ],
        "summary": "Diversificação neutra em mais de 9.000 empresas de países desenvolvidos e emergentes.",
    },
    {
        "ticker": "QQQM",
        "name": "Invesco NASDAQ 100 ETF",
        "asset_class": "internacional",
        "currency": "USD",
        "sector": "Tecnologia / Crescimento",
        "price": 212.40,
        "pe_ratio": 31.8,
        "pb_ratio": 7.5,
        "lpa": 6.68,
        "vpa": 28.32,
        "dpa_12m": 1.27,
        "dividend_yield_pct": 0.6,
        "roe_pct": 28.4,
        "net_margin_pct": 21.0,
        "admin_fee_pct": 0.15,
        "revenue_cagr_5y_pct": 14.5,
        "earnings_cagr_5y_pct": 18.2,
        "strengths": [
            "Margens líquidas superiores a 20% e liderança global em IA e nuvem",
            "Versão mais barata do QQQ (0,15% a.a.) ideal para buy & hold",
        ],
        "risks": [
            "Alta sensibilidade às taxas dos Treasuries e volatilidade acima do S&P 500",
        ],
        "summary": "Exposição concentrada nas líderes globais de tecnologia, semicondutores e IA.",
    },
    # Renda Fixa referência
    {
        "ticker": "TESOURO-IPCA-2035",
        "name": "Tesouro IPCA+ 2035",
        "asset_class": "renda_fixa",
        "currency": "BRL",
        "sector": "Inflação",
        "price": 1.00,
        "dividend_yield_pct": 6.35,
        "strengths": [
            "Garante ganho real acima da inflação (IPCA + 6,35% a.a.) até o vencimento",
            "Risco soberano (menor risco de crédito em BRL)",
        ],
        "risks": [
            "Marcação a mercado negativa em caso de resgate antecipado com juros subindo",
        ],
        "summary": "Juro real garantido pelo Tesouro Nacional acima da inflação (IPCA + 6,35% a.a.).",
    },
    {
        "ticker": "TESOURO-SELIC",
        "name": "Tesouro Selic (LFT)",
        "asset_class": "renda_fixa",
        "currency": "BRL",
        "sector": "Pós-Fixado",
        "price": 1.00,
        "dividend_yield_pct": 12.15,
        "strengths": [
            "Liquidez D+1 com baixíssima volatilidade para reserva e caixa de oportunidade",
            "Acompanha integralmente a taxa básica de juros (Selic)",
        ],
        "risks": [
            "Rentabilidade nominal diminui em ciclos prolongados de queda de juros",
        ],
        "summary": "Menor risco de mercado do país; ideal para reserva de emergência e caixa de oportunidade.",
    },
    # Cripto
    {
        "ticker": "BTC",
        "name": "Bitcoin",
        "asset_class": "cripto",
        "currency": "USD",
        "sector": "Criptoativo",
        "price": 94500.00,
        "dividend_yield_pct": 0.0,
        "strengths": [
            "Oferta matematicamente limitada a 21 milhões de unidades e alta liquidez global",
            "Adoção institucional crescente via ETFs spot regulados",
        ],
        "risks": [
            "Não gera fluxo de caixa; drawdowns históricos superiores a 50%",
        ],
        "summary": "Escassez programada (21M) e alta liquidez global; usar com peso controlado (2%–8%).",
    },
    {
        "ticker": "ETH",
        "name": "Ethereum",
        "asset_class": "cripto",
        "currency": "USD",
        "sector": "Smart Contracts",
        "price": 3450.00,
        "dividend_yield_pct": 0.0,
        "strengths": [
            "Principal rede de contratos inteligentes, DeFi e tokenização de ativos reais (RWA)",
        ],
        "risks": [
            "Concorrência de redes alternativas e volatilidade ainda maior que o Bitcoin",
        ],
        "summary": "Principal infraestrutura de contratos inteligentes e tokenização; volatilidade elevada.",
    },
]


def _compute_pillars_and_valuation(row: dict, live_price: float) -> tuple[FundamentalPillars, int, dict]:
    cls = row["asset_class"]
    pe = row.get("pe_ratio")
    pb = row.get("pb_ratio")
    ev = row.get("ev_ebitda")
    lpa = row.get("lpa")
    vpa = row.get("vpa")
    dpa = row.get("dpa_12m")
    dy = row.get("dividend_yield_pct")
    payout = row.get("payout_pct")
    roe = row.get("roe_pct")
    roic = row.get("roic_pct")
    net_m = row.get("net_margin_pct")
    debt = row.get("debt_ebitda")
    liq = row.get("current_liquidity")
    rev_cagr = row.get("revenue_cagr_5y_pct")
    earn_cagr = row.get("earnings_cagr_5y_pct")
    vac = row.get("vacancy_pct")

    # Valuation models
    earnings_yield = round(100.0 / pe, 2) if pe and pe > 0 else None
    graham_fp = round(math.sqrt(22.5 * lpa * vpa), 2) if (lpa and vpa and lpa > 0 and vpa > 0) else None
    graham_up = round(((graham_fp / live_price) - 1.0) * 100.0, 1) if (graham_fp and live_price > 0) else None

    bazin_rate = 0.08 if cls == "fiis" else 0.06
    bazin_fp = round(dpa / bazin_rate, 2) if (dpa and dpa > 0) else None
    bazin_up = round(((bazin_fp / live_price) - 1.0) * 100.0, 1) if (bazin_fp and live_price > 0) else None

    # Determine valuation status
    upsides = [u for u in (graham_up, bazin_up) if u is not None]
    if cls == "fiis" and pb is not None:
        if pb <= 0.98:
            val_status = "atrativo"
        elif pb <= 1.05:
            val_status = "justo"
        else:
            val_status = "esticado"
    elif upsides:
        avg_up = sum(upsides) / len(upsides)
        if avg_up >= 15.0:
            val_status = "atrativo"
        elif avg_up >= -10.0:
            val_status = "justo"
        else:
            val_status = "esticado"
    else:
        val_status = "n/a"

    # 4 Fundamental Pillars (0-25 each -> total 0-100)
    if cls == "renda_fixa":
        pillars = FundamentalPillars(valuation=23, profitability=22, solvency=25, growth_income=23)
    elif cls == "cripto":
        p_sol = 20 if row["ticker"] == "BTC" else 17
        pillars = FundamentalPillars(valuation=18, profitability=19, solvency=p_sol, growth_income=22)
    elif cls == "fiis":
        v_score = 24 if (pb is not None and pb <= 0.96) else (20 if (pb is not None and pb <= 1.03) else 15)
        p_score = 23 if (dy is not None and dy >= 10.0) else (20 if (dy is not None and dy >= 8.5) else 17)
        s_score = 24 if (vac is not None and vac <= 3.0) else (21 if (vac is not None and vac <= 7.0) else 16)
        g_score = 22 if (row.get("properties_count") or 0) >= 20 else 18
        pillars = FundamentalPillars(valuation=v_score, profitability=p_score, solvency=s_score, growth_income=g_score)
    else:
        # Valuation pillar (0-25) — negative multiples indicate losses/negative equity and must NOT earn bonuses
        v_score = 12
        if pe is not None:
            if pe <= 0:
                v_score -= 5
            elif pe <= 8:
                v_score += 8
            elif pe <= 14:
                v_score += 5
            elif pe <= 22:
                v_score += 2
            else:
                v_score -= 3
        if pb is not None:
            if pb <= 0:
                v_score -= 4
            elif pb <= 1.5:
                v_score += 5
            elif pb <= 3.0:
                v_score += 2
            elif pb > 6.0:
                v_score -= 2
        if ev is not None:
            if ev <= 0:
                v_score -= 2
            elif ev <= 7.0:
                v_score += 2
        v_score = max(4, min(25, v_score))

        # Profitability pillar (0-25)
        p_score = 12
        if roe is not None:
            if roe < 0:
                p_score -= 4
            elif roe >= 22:
                p_score += 8
            elif roe >= 15:
                p_score += 5
            elif roe >= 10:
                p_score += 2
        if roic is not None:
            if roic < 0:
                p_score -= 3
            elif roic >= 15:
                p_score += 4
        if net_m is not None:
            if net_m < 0:
                p_score -= 3
            elif net_m >= 18:
                p_score += 3
        p_score = max(4, min(25, p_score))

        # Solvency pillar (0-25)
        # Negative debt/EBITDA is only net-cash strength when company is profitable (not negative EBITDA!)
        s_score = 19
        is_distressed_ebitda = (
            (ev is not None and ev <= 0)
            or (net_m is not None and net_m < 0 and (pe is None or pe <= 0))
        )
        if debt is not None:
            if debt < 0 and is_distressed_ebitda:
                s_score = 8
            elif debt <= 0.5:
                s_score = 25
            elif debt <= 1.5:
                s_score = 23
            elif debt <= 2.5:
                s_score = 20
            elif debt <= 3.5:
                s_score = 16
            else:
                s_score = 12
        elif cls == "acoes_br" and row["sector"] == "Financeiro":
            s_score = 22 if (roe or 0) >= 18 else 18
        elif cls == "internacional":
            s_score = 23 if not is_distressed_ebitda else 10
        if liq is not None and liq >= 1.5:
            s_score = min(25, s_score + 1)

        # Growth & Income pillar (0-25)
        g_score = 10
        if earn_cagr is not None:
            if earn_cagr >= 15:
                g_score += 9
            elif earn_cagr >= 10:
                g_score += 6
            elif earn_cagr >= 5:
                g_score += 3
        if rev_cagr is not None and rev_cagr >= 10:
            g_score += 3
        if dy is not None:
            if dy >= 7.0:
                g_score += 6
            elif dy >= 3.0:
                g_score += 4
            elif dy >= 1.2:
                g_score += 2
        if payout is not None and 35 <= payout <= 85:
            g_score += 1
        g_score = max(8, min(25, g_score))

        pillars = FundamentalPillars(
            valuation=v_score,
            profitability=p_score,
            solvency=s_score,
            growth_income=g_score,
        )

    total_score = pillars.valuation + pillars.profitability + pillars.solvency + pillars.growth_income
    computed = {
        "earnings_yield_pct": earnings_yield,
        "graham_fair_price": graham_fp,
        "graham_upside_pct": graham_up,
        "bazin_fair_price": bazin_fp,
        "bazin_upside_pct": bazin_up,
        "valuation_status": val_status,
    }
    return pillars, total_score, computed


def _reprice(row: dict, price: float, new_shares: float = 1.0) -> dict:
    """Move the catalog multiples from the catalog price to the current one; the fundamentals stay the same.

    ``new_shares`` is how many shares one catalog share became through splits and bonuses since then.
    """
    out = dict(row)
    ratio = price * new_shares / float(row["price"])
    for key in ("lpa", "vpa", "dpa_12m"):
        if row.get(key) is not None and new_shares != 1.0:
            out[key] = round(row[key] / new_shares, 4)
    for key in ("pe_ratio", "pb_ratio"):
        if row.get(key) is not None:
            out[key] = round(row[key] * ratio, 2)
    if row.get("dividend_yield_pct") is not None:
        out["dividend_yield_pct"] = round(row["dividend_yield_pct"] / ratio, 2)
    ev, debt = row.get("ev_ebitda"), row.get("debt_ebitda")
    if ev is not None and debt is not None and ev > debt:
        out["ev_ebitda"] = round((ev - debt) * ratio + debt, 2)  # only the market cap follows the price
    return out


def _with_cvm(row: dict, price: float, stmt: CvmStatementCache | None, splits: list[SplitEvent]) -> dict | None:
    """Replace the catalog figures with the ones of the last annual report; None when it has no share count."""
    if stmt is None or not stmt.shares or stmt.equity_parent is None:
        return None
    symbol = infer_yahoo_symbol(row["ticker"], row["asset_class"])
    year_end = date(stmt.fiscal_year, 12, 31)
    later = math.prod(e.factor for e in splits if e.symbol == symbol and e.event_date > year_end)
    shares_bn = stmt.shares * later / SHARES_PER_UNIT.get(row["ticker"], 1) / 1e9
    income = stmt.net_income_parent if stmt.net_income_parent is not None else stmt.net_income
    market_cap = price * shares_bn
    has_ebitda = stmt.ebitda is not None and stmt.ebitda > 0

    def ratio(value: float | None, base: float | None, scale: float = 1.0) -> float | None:
        return round(value / base * scale, 2) if value is not None and base else None

    out = dict(row)
    out.update(
        lpa=ratio(income, shares_bn),
        vpa=ratio(stmt.equity_parent, shares_bn),
        dpa_12m=ratio(stmt.dividends_paid, shares_bn),
        pe_ratio=ratio(market_cap, income),
        pb_ratio=ratio(market_cap, stmt.equity_parent),
        dividend_yield_pct=ratio(stmt.dividends_paid, market_cap, 100.0),
        payout_pct=ratio(stmt.dividends_paid, income, 100.0) if income > 0 else None,
        roe_pct=ratio(income, stmt.equity_parent, 100.0) if stmt.equity_parent > 0 else None,
        roic_pct=None,  # the annual report summary has no operating tax
        net_margin_pct=ratio(stmt.net_income, stmt.revenue, 100.0),
        ebitda_margin_pct=ratio(stmt.ebitda, stmt.revenue, 100.0),
        debt_ebitda=ratio(stmt.net_debt, stmt.ebitda) if has_ebitda else None,
        ev_ebitda=ratio(market_cap + stmt.net_debt, stmt.ebitda) if has_ebitda and stmt.net_debt is not None else None,
        fundamentals_source=f"CVM {stmt.fiscal_year}",
    )
    return out


def list_screener_items(db: Session) -> list[ScreenerItem]:
    owned = {a.ticker.upper(): a for a in db.query(Asset).all()}
    cvm_fiis = get_cached_cvm_fiis_map(db)
    statements: dict[str, CvmStatementCache] = {}
    for stmt in db.query(CvmStatementCache).order_by(CvmStatementCache.fiscal_year).all():
        statements[stmt.ticker] = stmt  # the last one is the most recent
    db_splits = db.query(SplitEvent).all()
    new_shares: dict[str, float] = {}
    for event in (e for e in db_splits if e.event_date >= CATALOG_DATE):
        new_shares[event.symbol] = new_shares.get(event.symbol, 1.0) * event.factor
    items: list[ScreenerItem] = []

    for row in SCREENER_UNIVERSE:
        ticker = row["ticker"].upper()
        owned_asset = owned.get(ticker)
        live_price = (
            float(owned_asset.last_price)
            if owned_asset and owned_asset.last_price and owned_asset.last_price > 0
            else float(row["price"])
        )
        cvm_info = cvm_fiis.get(ticker) if row["asset_class"] == "fiis" else None
        effective_row = _with_cvm(row, live_price, statements.get(ticker), db_splits) or _reprice(row, live_price, new_shares.get(row.get("yahoo_symbol") or infer_yahoo_symbol(ticker, row["asset_class"]), 1.0))
        if cvm_info is not None:
            if cvm_info.vpa and cvm_info.vpa > 0:
                effective_row["vpa"] = round(cvm_info.vpa, 2)
                effective_row["pb_ratio"] = round(live_price / cvm_info.vpa, 2)
            if cvm_info.vacancia_fisica_pct is not None:
                effective_row["vacancy_pct"] = round(cvm_info.vacancia_fisica_pct, 2)
            if cvm_info.dividend_yield_mensal_pct is not None and cvm_info.dividend_yield_mensal_pct > 0:
                effective_row["dividend_yield_pct"] = round(cvm_info.dividend_yield_mensal_pct * 12.0, 2)
        pillars, total_score, computed = _compute_pillars_and_valuation(effective_row, live_price)

        items.append(
            ScreenerItem(
                ticker=ticker,
                name=effective_row["name"],
                asset_class=effective_row["asset_class"],
                asset_class_label=ASSET_CLASSES[effective_row["asset_class"]]["label"],
                currency=effective_row["currency"],
                sector=effective_row["sector"],
                price=round(live_price, 2),
                price_from_catalog=live_price == float(row["price"]),
                fundamentals_source=effective_row.get("fundamentals_source", "Catálogo"),
                pe_ratio=effective_row.get("pe_ratio"),
                pb_ratio=effective_row.get("pb_ratio"),
                ev_ebitda=effective_row.get("ev_ebitda"),
                lpa=effective_row.get("lpa"),
                vpa=effective_row.get("vpa"),
                dpa_12m=effective_row.get("dpa_12m"),
                dividend_yield_pct=effective_row.get("dividend_yield_pct"),
                payout_pct=effective_row.get("payout_pct"),
                roe_pct=effective_row.get("roe_pct"),
                roic_pct=effective_row.get("roic_pct"),
                net_margin_pct=effective_row.get("net_margin_pct"),
                ebitda_margin_pct=effective_row.get("ebitda_margin_pct"),
                debt_ebitda=effective_row.get("debt_ebitda"),
                current_liquidity=effective_row.get("current_liquidity"),
                revenue_cagr_5y_pct=effective_row.get("revenue_cagr_5y_pct"),
                earnings_cagr_5y_pct=effective_row.get("earnings_cagr_5y_pct"),
                vacancy_pct=effective_row.get("vacancy_pct"),
                admin_fee_pct=effective_row.get("admin_fee_pct"),
                properties_count=effective_row.get("properties_count"),
                earnings_yield_pct=computed["earnings_yield_pct"],
                graham_fair_price=computed["graham_fair_price"],
                graham_upside_pct=computed["graham_upside_pct"],
                bazin_fair_price=computed["bazin_fair_price"],
                bazin_upside_pct=computed["bazin_upside_pct"],
                valuation_status=computed["valuation_status"],
                pillars=pillars,
                quality_score=total_score,
                strengths=effective_row.get("strengths", []),
                risks=effective_row.get("risks", []),
                summary=effective_row["summary"],
                in_portfolio=ticker in owned,
                cvm_fii_info=cvm_info,
            )
        )
    return items


def calculate_fundamental_valuation(req: ValuationRequest) -> ValuationResponse:
    """
    Calculate classical fundamental valuation models:
    1. Benjamin Graham Intrinsic Value
    2. Décio Bazin Dividend Ceiling Price
    3. Gordon Growth (Dividend Discount Model)
    4. Simplified 2-stage DCF based on EPS (LPA)
    """
    px = req.current_price
    models: list[ValuationModelResult] = []
    valid_prices: list[float] = []

    def mos(fp: float | None) -> float | None:
        if fp is None or px <= 0:
            return None
        return round(((fp / px) - 1.0) * 100.0, 2)

    # 1. Graham
    if req.lpa > 0 and req.vpa > 0:
        graham_fp = round(math.sqrt(req.graham_multiplier * req.lpa * req.vpa), 2)
        valid_prices.append(graham_fp)
        graham_note = "Indicado para empresas lucrativas com patrimônio sólido (evite em modelos asset-light puros)."
    else:
        graham_fp = None
        graham_note = "Requer LPA e VPA positivos para cálculo."

    models.append(
        ValuationModelResult(
            model="graham",
            label="Fórmula de Benjamin Graham",
            fair_price=graham_fp,
            margin_of_safety_pct=mos(graham_fp),
            formula=f"√({req.graham_multiplier:.1f} × LPA × VPA)",
            note=graham_note,
        )
    )

    # 2. Bazin (use 8% default for FIIs if caller kept the standard 6% equity default)
    bazin_yield_pct = req.bazin_target_yield_pct
    if req.asset_class == "fiis" and abs(bazin_yield_pct - 6.0) < 1e-6:
        bazin_yield_pct = 8.0
    if req.dpa > 0:
        bazin_fp = round(req.dpa / (bazin_yield_pct / 100.0), 2)
        valid_prices.append(bazin_fp)
        bazin_note = f"Preço máximo para garantir {bazin_yield_pct:.1f}% a.a. de dividendos com o DPA informado."
    else:
        bazin_fp = None
        bazin_note = "Informe o Dividendo por Ação (DPA 12m) para calcular o preço-teto."

    models.append(
        ValuationModelResult(
            model="bazin",
            label="Preço-Teto de Décio Bazin",
            fair_price=bazin_fp,
            margin_of_safety_pct=mos(bazin_fp),
            formula=f"DPA ÷ {bazin_yield_pct:.1f}%",
            note=bazin_note,
        )
    )

    # 3. Gordon Growth DDM
    ke = req.discount_rate_pct / 100.0
    g_term = req.terminal_growth_pct / 100.0
    if req.dpa > 0 and ke > g_term + 0.005:
        d1 = req.dpa * (1.0 + g_term)
        gordon_fp = round(d1 / (ke - g_term), 2)
        valid_prices.append(gordon_fp)
        gordon_note = f"Desconta dividendos perpétuos crescendo a {req.terminal_growth_pct:.1f}% a.a. com TMA de {req.discount_rate_pct:.1f}%."
    else:
        gordon_fp = None
        gordon_note = "Requer DPA > 0 e Taxa de Desconto (TMA) maior que o crescimento perpétuo."

    models.append(
        ValuationModelResult(
            model="gordon",
            label="Modelo de Gordon (DDM)",
            fair_price=gordon_fp,
            margin_of_safety_pct=mos(gordon_fp),
            formula="DPA × (1 + g) ÷ (TMA − g)",
            note=gordon_note,
        )
    )

    # 4. Simplified 2-stage DCF (EPS × FCF conversion)
    g_stage = req.growth_5y_pct / 100.0
    fcf_conv = req.fcf_conversion_pct / 100.0
    if req.lpa > 0 and ke > g_term + 0.005:
        pv_flows = 0.0
        fcf_t = req.lpa * fcf_conv
        for t in range(1, req.projection_years + 1):
            fcf_t = fcf_t * (1.0 + g_stage)
            pv_flows += fcf_t / ((1.0 + ke) ** t)
        terminal_val = (fcf_t * (1.0 + g_term)) / (ke - g_term)
        pv_terminal = terminal_val / ((1.0 + ke) ** req.projection_years)
        dcf_fp = round(pv_flows + pv_terminal, 2)
        valid_prices.append(dcf_fp)
        conv_lbl = f" (conversão FCF/LPA de {req.fcf_conversion_pct:.0f}%)" if req.fcf_conversion_pct != 100.0 else " (premissa FCF = 100% do LPA)"
        dcf_note = f"Projeta fluxo por ação crescendo {req.growth_5y_pct:.1f}% a.a. por {req.projection_years} anos + perpetuidade a {req.terminal_growth_pct:.1f}%{conv_lbl}."
    else:
        dcf_fp = None
        dcf_note = "Requer LPA > 0 e TMA maior que o crescimento perpétuo."

    models.append(
        ValuationModelResult(
            model="dcf",
            label="FCD Simplificado (2 Estágios — LPA/FCF)",
            fair_price=dcf_fp,
            margin_of_safety_pct=mos(dcf_fp),
            formula=f"VP(LPA×{req.fcf_conversion_pct:.0f}% {req.projection_years}a) + VP(Perpetuidade)",
            note=dcf_note,
        )
    )

    # Consensus (median of valid models to resist single-model outliers)
    if valid_prices:
        sorted_p = sorted(valid_prices)
        mid = len(sorted_p) // 2
        consensus_fp = (
            round(sorted_p[mid], 2)
            if len(sorted_p) % 2 == 1
            else round((sorted_p[mid - 1] + sorted_p[mid]) / 2.0, 2)
        )
        consensus_mos = mos(consensus_fp)
        if consensus_mos is not None and consensus_mos >= 15.0:
            verdict = "subavaliado"
        elif consensus_mos is not None and consensus_mos >= -10.0:
            verdict = "preco_justo"
        else:
            verdict = "esticado"
    else:
        consensus_fp = None
        consensus_mos = None
        verdict = "insuficiente"

    implied_pe = round(px / req.lpa, 2) if req.lpa > 0 else None
    implied_pb = round(px / req.vpa, 2) if req.vpa > 0 else None
    implied_dy = round((req.dpa / px) * 100.0, 2) if req.dpa > 0 else None
    earnings_yield = round((req.lpa / px) * 100.0, 2) if req.lpa > 0 else None

    base_fcf_ps = req.lpa * fcf_conv if req.lpa > 0 else 0.0
    reverse_dcf = compute_reverse_dcf(
        current_price=px,
        base_fcf_per_share=base_fcf_ps,
        discount_rate_pct=req.discount_rate_pct,
        terminal_growth_pct=req.terminal_growth_pct,
        projection_years=req.projection_years,
    )
    sensitivity_matrix = compute_dcf_sensitivity_matrix(
        current_price=px,
        base_fcf_per_share=base_fcf_ps,
        growth_5y_pct=req.growth_5y_pct,
        discount_rate_pct=req.discount_rate_pct,
        terminal_growth_pct=req.terminal_growth_pct,
        projection_years=req.projection_years,
    )

    return ValuationResponse(
        current_price=round(px, 2),
        earnings_yield_pct=earnings_yield,
        implied_pe=implied_pe,
        implied_pb=implied_pb,
        implied_dy_pct=implied_dy,
        consensus_fair_price=consensus_fp,
        consensus_mos_pct=consensus_mos,
        verdict=verdict,
        models=models,
        reverse_dcf=reverse_dcf,
        sensitivity_matrix=sensitivity_matrix,
    )


def lookup_ticker_live(req: TickerLookupRequest) -> TickerLookupResponse:
    ticker = req.ticker.strip().upper()
    yahoo_sym = infer_yahoo_symbol(ticker, req.asset_class) or ticker
    currency = "USD" if req.asset_class in ("internacional", "cripto") else "BRL"

    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_sym}"
    try:
        with httpx.Client(headers=HEADERS, follow_redirects=True) as client:
            resp = client.get(url, params={"interval": "1d", "range": "1mo"}, timeout=8.0)
            if resp.status_code == 200:
                results = resp.json().get("chart", {}).get("result")
                if results:
                    meta = results[0].get("meta", {})
                    price = meta.get("regularMarketPrice") or meta.get("chartPreviousClose")
                    high52 = meta.get("fiftyTwoWeekHigh")
                    low52 = meta.get("fiftyTwoWeekLow")
                    long_name = meta.get("longName") or meta.get("shortName") or ticker
                    cur = "USD" if str(meta.get("currency", currency)).upper() == "USD" else "BRL"
                    return TickerLookupResponse(
                        ticker=ticker,
                        yahoo_symbol=yahoo_sym,
                        name=str(long_name),
                        asset_class=req.asset_class,
                        currency=cur,
                        price=round(float(price), 6 if req.asset_class == "cripto" else 2) if price else None,
                        fifty_two_week_high=round(float(high52), 2) if high52 else None,
                        fifty_two_week_low=round(float(low52), 2) if low52 else None,
                        source="yahoo",
                        found=price is not None,
                    )
    except Exception:
        pass

    for row in SCREENER_UNIVERSE:
        if row["ticker"].upper() == ticker:
            return TickerLookupResponse(
                ticker=ticker,
                yahoo_symbol=yahoo_sym,
                name=row["name"],
                asset_class=row["asset_class"],
                currency=row["currency"],
                price=float(row["price"]),
                fifty_two_week_high=None,
                fifty_two_week_low=None,
                source="catalog",
                found=True,
            )

    return TickerLookupResponse(
        ticker=ticker,
        yahoo_symbol=yahoo_sym,
        name=ticker,
        asset_class=req.asset_class,
        currency=currency,
        price=None,
        fifty_two_week_high=None,
        fifty_two_week_low=None,
        source="offline",
        found=False,
    )


def list_study_checklists(db: Session) -> list[StudyChecklistItemOut]:
    summary = build_portfolio_summary(db)
    existing = {row.asset_id: row for row in db.query(StudyChecklist).all()}

    result: list[StudyChecklistItemOut] = []
    for h in summary.holdings:
        ck = existing.get(h.asset_id)
        moat = ck.moat_ok if ck else True
        debt = ck.debt_ok if ck else True
        val = ck.valuation_ok if ck else (h.weight_diff_pct <= 0)
        gov = ck.governance_ok if ck else True
        fit = ck.fit_ok if ck else True
        fair_price = ck.fair_price if ck else None
        risks_notes = ck.risks_notes if ck else None

        score = int(moat) + int(debt) + int(val) + int(gov) + int(fit)
        mos: float | None = None
        if fair_price is not None and fair_price > 0 and h.current_price_native > 0:
            mos = round(((fair_price / h.current_price_native) - 1.0) * 100.0, 2)

        result.append(
            StudyChecklistItemOut(
                asset_id=h.asset_id,
                ticker=h.ticker,
                name=h.name,
                asset_class=h.asset_class,
                asset_class_label=h.asset_class_label,
                currency=h.currency,
                current_price_native=h.current_price_native,
                target_score=h.target_score,
                moat_ok=moat,
                debt_ok=debt,
                valuation_ok=val,
                governance_ok=gov,
                fit_ok=fit,
                checklist_score=score,
                fair_price=fair_price,
                margin_of_safety_pct=mos,
                thesis_notes=h.thesis_notes,
                risks_notes=risks_notes,
            )
        )
    return result


def upsert_study_checklist(
    db: Session,
    asset: Asset,
    payload: StudyChecklistUpdate,
) -> StudyChecklistItemOut:
    ck = db.get(StudyChecklist, asset.id)
    now = datetime.now(timezone.utc)
    if ck is None:
        ck = StudyChecklist(asset_id=asset.id, updated_at=now)
        db.add(ck)

    ck.moat_ok = payload.moat_ok
    ck.debt_ok = payload.debt_ok
    ck.valuation_ok = payload.valuation_ok
    ck.governance_ok = payload.governance_ok
    ck.fit_ok = payload.fit_ok
    ck.fair_price = payload.fair_price
    ck.risks_notes = payload.risks_notes
    ck.updated_at = now

    if payload.thesis_notes is not None:
        asset.thesis_notes = payload.thesis_notes

    db.commit()

    items = list_study_checklists(db)
    for item in items:
        if item.asset_id == asset.id:
            return item
    raise RuntimeError("Checklist item not found after upsert.")
