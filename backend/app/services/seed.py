from datetime import date, datetime, timezone
from sqlalchemy.orm import Session

from app.models import AlertRule, Asset, InvestmentDecisionLog, StudyChecklist, TaxPayment, TaxWithholding, Transaction
from app.services.market_data import ensure_default_indicators
from app.services.portfolio import ensure_default_targets


def seed_sample_portfolio(db: Session, force: bool = False) -> bool:
    """
    Populate a realistic Brazilian multi-asset study portfolio across all 5 asset classes.
    Returns True if data was inserted, False if assets already exist and force=False.
    """
    ensure_default_targets(db)
    ensure_default_indicators(db)

    existing_count = db.query(Asset).count()
    if existing_count > 0 and not force:
        return False

    if force:
        # Journal, alerts, studies and tax payments are about the previous assets; the investment policy is kept
        for model in (InvestmentDecisionLog, AlertRule, StudyChecklist, TaxPayment, TaxWithholding, Transaction):
            db.query(model).delete()
        db.query(Asset).delete()
        db.commit()

    now = datetime.now(timezone.utc)

    sample_assets = [
        # Ações BR (Meta classe: 30%)
        {
            "ticker": "WEGE3",
            "yahoo_symbol": "WEGE3.SA",
            "name": "WEG S.A.",
            "asset_class": "acoes_br",
            "currency": "BRL",
            "sector": "Bens Industriais",
            "target_score": 9.0,
            "thesis_notes": "Crescimento global consistente, receita dolarizada e ROIC elevado.",
            "last_price": 52.40,
            "txs": [
                ("buy", date(2025, 3, 12), 80, 44.80, 0.0, 1.0, "Aporte inicial"),
                ("buy", date(2025, 9, 18), 40, 49.20, 0.0, 1.0, "Reforço de posição"),
                ("dividend", date(2026, 3, 15), 120, 0.34, 0.0, 1.0, "Dividendos 1T"),
                ("dividend", date(2026, 8, 14), 120, 0.38, 0.0, 1.0, "Dividendos intermediários"),
            ],
        },
        {
            "ticker": "ITUB4",
            "yahoo_symbol": "ITUB4.SA",
            "name": "Itaú Unibanco PN",
            "asset_class": "acoes_br",
            "currency": "BRL",
            "sector": "Financeiro",
            "target_score": 8.0,
            "thesis_notes": "Banco líder em rentabilidade (ROE > 20%) e forte pagador de proventos.",
            "last_price": 36.90,
            "txs": [
                ("buy", date(2025, 2, 10), 150, 32.50, 0.0, 1.0, "Posição core bancos"),
                ("dividend", date(2026, 2, 20), 150, 1.25, 0.0, 1.0, "Dividendo extraordinário"),
                ("jcp", date(2026, 6, 10), 150, 0.42, 11.03, 1.0, "JCP semestral"),
                ("jcp", date(2026, 11, 18), 150, 0.55, 14.44, 1.0, "JCP 2º semestre"),
            ],
        },
        {
            "ticker": "EGIE3",
            "yahoo_symbol": "EGIE3.SA",
            "name": "Engie Brasil Energia",
            "asset_class": "acoes_br",
            "currency": "BRL",
            "sector": "Utilidade Pública",
            "target_score": 7.0,
            "thesis_notes": "Geração e transmissão previsível, proteção contra inflação e bons dividendos.",
            "last_price": 43.10,
            "txs": [
                ("buy", date(2025, 5, 7), 70, 41.00, 0.0, 1.0, "Exposição setor elétrico"),
                ("dividend", date(2026, 1, 22), 70, 1.65, 0.0, 1.0, "Dividendos semestrais"),
                ("dividend", date(2026, 7, 25), 70, 1.48, 0.0, 1.0, "Dividendos intercalares"),
            ],
        },
        # FIIs (Meta classe: 20%)
        {
            "ticker": "HGLG11",
            "yahoo_symbol": "HGLG11.SA",
            "name": "Pátria Log (CSHG Logística)",
            "asset_class": "fiis",
            "currency": "BRL",
            "sector": "Logística",
            "target_score": 9.0,
            "thesis_notes": "Galpões logísticos AAA, baixa vacância e gestão consolidada.",
            "last_price": 159.80,
            "txs": [
                ("buy", date(2025, 4, 5), 30, 155.00, 0.0, 1.0, "Base tijolo logística"),
                ("dividend", date(2026, 1, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 2, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 3, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 4, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 5, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 6, 14), 30, 1.15, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 7, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 8, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 9, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 10, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 11, 14), 30, 1.10, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 12, 14), 30, 1.20, 0.0, 1.0, "Rendimento mensal + extra"),
            ],
        },
        {
            "ticker": "KNCR11",
            "yahoo_symbol": "KNCR11.SA",
            "name": "Kinea Rendimentos Imobiliários",
            "asset_class": "fiis",
            "currency": "BRL",
            "sector": "Papel (CRI)",
            "target_score": 7.0,
            "thesis_notes": "FII de papel high grade atrelado ao CDI para equilibrar a carteira de tijolo.",
            "last_price": 104.20,
            "txs": [
                ("buy", date(2025, 6, 11), 35, 102.40, 0.0, 1.0, "FII papel CDI"),
                ("dividend", date(2026, 1, 14), 35, 0.98, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 2, 14), 35, 1.00, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 3, 14), 35, 1.01, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 4, 14), 35, 1.00, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 5, 14), 35, 1.02, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 6, 14), 35, 1.03, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 7, 14), 35, 1.01, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 8, 14), 35, 1.04, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 9, 14), 35, 1.02, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 10, 14), 35, 1.05, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 11, 14), 35, 1.04, 0.0, 1.0, "Rendimento mensal"),
                ("dividend", date(2026, 12, 14), 35, 1.06, 0.0, 1.0, "Rendimento mensal"),
            ],
        },
        # Renda Fixa (Meta classe: 25%)
        {
            "ticker": "TESOURO-SELIC",
            "yahoo_symbol": None,
            "name": "Tesouro Selic / Reserva de Oportunidade",
            "asset_class": "renda_fixa",
            "currency": "BRL",
            "sector": "Pós-Fixado",
            "target_score": 6.0,
            "thesis_notes": "Liquidez diária para reserva de oportunidade e redução de volatilidade.",
            "rf_indexer": "CDI",
            "rf_rate": 100.0,
            "rf_maturity_date": "2029-03-01",
            "last_price": 1.0,
            "txs": [
                ("buy", date(2025, 4, 2), 6500.0, 1.0, 0.0, 1.0, "Aplicação reserva"),
            ],
        },
        {
            "ticker": "TESOURO-IPCA-2035",
            "yahoo_symbol": None,
            "name": "Tesouro IPCA+ 2035",
            "asset_class": "renda_fixa",
            "currency": "BRL",
            "sector": "Inflação",
            "target_score": 8.0,
            "thesis_notes": "Proteção real de longo prazo contra inflação com juros compostos reais.",
            "rf_indexer": "IPCA",
            "rf_rate": 6.35,
            "rf_maturity_date": "2035-05-15",
            "last_price": 1.0,
            "txs": [
                ("buy", date(2025, 7, 15), 4500.0, 1.0, 0.0, 1.0, "Trava de juro real"),
            ],
        },
        # Internacional (Meta classe: 20%)
        {
            "ticker": "VOO",
            "yahoo_symbol": "VOO",
            "name": "Vanguard S&P 500 ETF",
            "asset_class": "internacional",
            "currency": "USD",
            "sector": "ETF Índice EUA",
            "target_score": 9.0,
            "thesis_notes": "Exposição ampla às 500 maiores empresas americanas com taxa de 0,03%.",
            "last_price": 542.50,
            "txs": [
                ("buy", date(2025, 5, 20), 2.2, 495.00, 0.0, 5.45, "Dolarização S&P 500"),
                ("dividend", date(2026, 3, 28), 2.2, 1.72, 0.0, 5.60, "Dividendo trimestral Q1"),
                ("dividend", date(2026, 6, 29), 2.2, 1.76, 0.0, 5.62, "Dividendo trimestral Q2"),
                ("dividend", date(2026, 9, 28), 2.2, 1.78, 0.0, 5.64, "Dividendo trimestral Q3"),
            ],
        },
        {
            "ticker": "SCHD",
            "yahoo_symbol": "SCHD",
            "name": "Schwab U.S. Dividend Equity ETF",
            "asset_class": "internacional",
            "currency": "USD",
            "sector": "ETF Dividendos EUA",
            "target_score": 6.0,
            "thesis_notes": "Complemento de qualidade e crescimento de dividendos em dólar.",
            "last_price": 28.90,
            "txs": [
                ("buy", date(2025, 10, 10), 20.0, 27.40, 0.0, 5.55, "Dividendos EUA"),
                ("dividend", date(2026, 3, 25), 20.0, 0.25, 0.0, 5.60, "Dividendo trimestral Q1"),
                ("dividend", date(2026, 6, 26), 20.0, 0.26, 0.0, 5.62, "Dividendo trimestral Q2"),
                ("dividend", date(2026, 9, 25), 20.0, 0.27, 0.0, 5.64, "Dividendo trimestral Q3"),
            ],
        },
        # Criptomoedas (Meta classe: 5%)
        {
            "ticker": "BTC",
            "yahoo_symbol": "BTC-USD",
            "name": "Bitcoin",
            "asset_class": "cripto",
            "currency": "USD",
            "sector": "Criptoativo",
            "target_score": 10.0,
            "thesis_notes": "Reserva digital escassa e assimetria de retorno com peso controlado na carteira.",
            "last_price": 94500.0,
            "txs": [
                ("buy", date(2025, 8, 5), 0.0045, 82000.0, 0.0, 5.50, "Exposição controlada BTC"),
            ],
        },
    ]

    for item in sample_assets:
        asset = Asset(
            ticker=item["ticker"],
            yahoo_symbol=item["yahoo_symbol"],
            name=item["name"],
            asset_class=item["asset_class"],
            currency=item["currency"],
            sector=item["sector"],
            target_score=item["target_score"],
            thesis_notes=item["thesis_notes"],
            rf_indexer=item.get("rf_indexer"),
            rf_rate=item.get("rf_rate"),
            rf_maturity_date=item.get("rf_maturity_date"),
            last_price=item["last_price"],
            price_updated_at=now,
            price_source="calculated" if item["asset_class"] == "renda_fixa" else "seed",
        )
        db.add(asset)
        db.flush()

        for tx_type, trade_date, qty, unit_price, fees, fx_rate, notes in item["txs"]:
            db.add(
                Transaction(
                    asset_id=asset.id,
                    tx_type=tx_type,
                    trade_date=trade_date,
                    quantity=qty,
                    unit_price=unit_price,
                    fees=fees,
                    fx_rate=fx_rate,
                    notes=notes,
                )
            )

    db.commit()
    return True
