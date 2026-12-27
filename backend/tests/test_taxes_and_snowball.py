from datetime import date
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import Asset, Transaction
from app.services.dividends import build_dividends_summary
from app.services.seed import seed_sample_portfolio
from app.services.taxes_br import build_tax_report


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    s = Session()
    try:
        yield s
    finally:
        s.close()


def test_taxes_br_strict_regime_isolation_and_exemption_rules(db_session):
    # Create 1 Ação BR, 1 FII, 1 Internacional, 1 Cripto
    acao = Asset(ticker="WEGE3", name="WEG", asset_class="acoes_br", currency="BRL", last_price=40.0)
    fii = Asset(ticker="HGLG11", name="Patria Log", asset_class="fiis", currency="BRL", last_price=140.0)
    intl = Asset(ticker="AAPL", name="Apple", asset_class="internacional", currency="USD", last_price=200.0)
    btc = Asset(ticker="BTC", name="Bitcoin", asset_class="cripto", currency="USD", last_price=90000.0)
    db_session.add_all([acao, fii, intl, btc])
    db_session.flush()

    txs = [
        # 1) Ação BR: buy 1000 @ R$30 = R$30k; Jan sell 200 @ R$25 -> loss R$1.000 (accumulates in Ações pool)
        Transaction(asset_id=acao.id, tx_type="buy", trade_date=date(2026, 1, 5), quantity=1000, unit_price=30.0, fees=0.0, fx_rate=1.0),
        Transaction(asset_id=acao.id, tx_type="sell", trade_date=date(2026, 1, 20), quantity=200, unit_price=25.0, fees=0.0, fx_rate=1.0),
        # Feb sell 400 @ R$40 = R$16k (<= R$20k -> EXEMPT! Profit R$4k must NOT consume R$1k carryforward loss!)
        Transaction(asset_id=acao.id, tx_type="sell", trade_date=date(2026, 2, 10), quantity=400, unit_price=40.0, fees=0.0, fx_rate=1.0),
        # Mar sell 400 @ R$60 = R$24k (> R$20k -> profit R$12k, offsets R$1k loss -> taxable R$11k -> 15% = R$1.650)
        Transaction(asset_id=acao.id, tx_type="sell", trade_date=date(2026, 3, 15), quantity=400, unit_price=60.0, fees=0.0, fx_rate=1.0),

        # 2) FII: buy 100 @ R$150 = R$15k; Feb sell 50 @ R$170 = R$8.5k -> profit R$1.000
        # NO R$20k exemption and MUST NOT use Ações BR R$1k loss! Tax = 20% * 1000 = R$200 (DARF 6015)
        Transaction(asset_id=fii.id, tx_type="buy", trade_date=date(2026, 1, 5), quantity=100, unit_price=150.0, fees=0.0, fx_rate=1.0),
        Transaction(asset_id=fii.id, tx_type="sell", trade_date=date(2026, 2, 12), quantity=50, unit_price=170.0, fees=0.0, fx_rate=1.0),

        # 3) Exterior (Lei 14.754/2023): 2025 realized loss R$1.000; 2026 gain R$2.000 + dividend R$500 -> net R$1.500 * 15% = R$225
        Transaction(asset_id=intl.id, tx_type="buy", trade_date=date(2025, 2, 1), quantity=10, unit_price=100.0, fees=0.0, fx_rate=5.0),
        Transaction(asset_id=intl.id, tx_type="sell", trade_date=date(2025, 6, 1), quantity=5, unit_price=60.0, fees=0.0, fx_rate=5.0),  # loss -1000 BRL
        Transaction(asset_id=intl.id, tx_type="sell", trade_date=date(2026, 4, 1), quantity=5, unit_price=180.0, fees=0.0, fx_rate=5.0),  # gain +2000 BRL
        Transaction(asset_id=intl.id, tx_type="dividend", trade_date=date(2026, 5, 1), quantity=1, unit_price=100.0, fees=0.0, fx_rate=5.0),  # div +500 BRL

        # 4) Cripto Nacional: buy 1 BTC @ R$40k; sell 0.5 @ R$60k (R$30k <= R$35k -> exempt);
        # later sell 0.5 @ R$80k (R$40k > R$35k -> gain R$20k -> 15% = R$3.000)
        Transaction(asset_id=btc.id, tx_type="buy", trade_date=date(2026, 1, 2), quantity=1.0, unit_price=40000.0, fees=0.0, fx_rate=1.0),
        Transaction(asset_id=btc.id, tx_type="sell", trade_date=date(2026, 4, 5), quantity=0.5, unit_price=60000.0, fees=0.0, fx_rate=1.0),
        Transaction(asset_id=btc.id, tx_type="sell", trade_date=date(2026, 5, 5), quantity=0.5, unit_price=80000.0, fees=0.0, fx_rate=1.0),
    ]
    db_session.add_all(txs)
    db_session.commit()

    rep = build_tax_report(db_session, year=2026, crypto_custody="nacional")

    # Verify Ações BR Feb exempt & Mar taxed after R$1k offset
    feb_acao = next(r for r in rep.monthly_apurations if r.month == "2026-02" and r.regime == "acoes_br")
    assert feb_acao.exempt is True and feb_acao.tax_due_brl == 0.0 and feb_acao.loss_offset_brl == 0.0

    mar_acao = next(r for r in rep.monthly_apurations if r.month == "2026-03" and r.regime == "acoes_br")
    assert mar_acao.exempt is False
    assert mar_acao.loss_offset_brl == pytest.approx(1000.0)
    assert mar_acao.taxable_gain_brl == pytest.approx(11000.0)
    assert mar_acao.tax_due_brl == pytest.approx(1650.0)
    assert rep.loss_carryforward_acoes_brl == 0.0

    # Verify FII Feb taxed at 20% with zero cross-class offset
    feb_fii = next(r for r in rep.monthly_apurations if r.month == "2026-02" and r.regime == "fiis")
    assert feb_fii.exempt is False and feb_fii.loss_offset_brl == 0.0
    assert feb_fii.tax_due_brl == pytest.approx(200.0) and feb_fii.darf_code == "6015"

    # Verify Exterior Lei 14.754/2023 annual 15% after 2025 loss offset
    ext_2026 = next(r for r in rep.exterior_annual if r.year == 2026)
    assert ext_2026.loss_offset_brl == pytest.approx(1000.0)
    assert ext_2026.taxable_base_brl == pytest.approx(1500.0)
    assert ext_2026.tax_due_brl == pytest.approx(225.0)
    assert rep.exterior_tax_due_year_brl == pytest.approx(225.0)

    # Verify Cripto Nacional: April exempt (<= R$35k), May taxed at 15% (R$3.000)
    apr_c = next(r for r in rep.monthly_apurations if r.month == "2026-04" and r.regime == "cripto_br")
    assert apr_c.exempt is True and apr_c.tax_due_brl == 0.0
    may_c = next(r for r in rep.monthly_apurations if r.month == "2026-05" and r.regime == "cripto_br")
    assert may_c.exempt is False and may_c.tax_due_brl == pytest.approx(3000.0)

    # Verify remaining FII position (50 units @ cost R$150, last_price R$140 -> loss R$500) flagged for Tax-Loss Harvesting
    assert any(h.ticker == "HGLG11" and h.potential_tax_saving_brl == pytest.approx(100.0) for h in rep.harvest_opportunities)
    assert any(p.ticker == "HGLG11" and p.rfb_group.startswith("07") for p in rep.irpf_positions)


def test_dividend_snowball_12m_projection_and_upcoming_events(db_session):
    seed_sample_portfolio(db_session, force=True)
    div = build_dividends_summary(db_session)

    assert div.projected_12m_brl > 0
    assert div.projected_monthly_avg_brl == pytest.approx(div.projected_12m_brl / 12.0, abs=0.05)
    assert len(div.projected_by_month) == 12
    # Cumulative snowball must be monotonically non-decreasing
    cums = [m.cumulative_brl for m in div.projected_by_month]
    assert all(cums[i] <= cums[i + 1] for i in range(len(cums) - 1))
    assert cums[-1] == pytest.approx(div.projected_12m_brl, abs=0.05)
    assert len(div.upcoming_events) >= 4
    # Estimated ex-dates must never fall on weekends
    for ev in div.upcoming_events:
        assert date.fromisoformat(ev.estimated_ex_date).weekday() < 5
