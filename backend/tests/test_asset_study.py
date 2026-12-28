"""Everything about one asset: figures against the market, and a thesis that only says what the user said."""

from datetime import date

import pytest

from app.market_db import MarketSession, forget_registry
from app.models import Asset, CvmFiiCache, CvmQuarterResult, StudyChecklist
from app.services.asset_study import build_asset_study, compare
from tests.test_market_screener import client, db, listed, statement  # noqa: F401


def test_position_among_the_others():
    others = [float(n) for n in range(1, 101)]
    cheap = compare(25.5, others, "low")
    assert (cheap.better_than_pct, cheap.count, cheap.median) == (75, 100, 50.5)
    assert (cheap.low, cheap.first_quarter, cheap.third_quarter, cheap.high) == (10.9, 25.75, 75.25, 90.1)
    assert compare(25.5, others, "high").better_than_pct == 25
    assert compare(5.0, [5.0] * 40, "low").better_than_pct == compare(5.0, [5.0] * 40, "high").better_than_pct == 50
    assert compare(5.0, others[:19], "low") is None  # too few to compare


@pytest.fixture()
def market(db):
    with MarketSession() as m:
        # P/L from 1 to 30: price n, one real of profit a share
        m.add_all([listed(f"A{chr(65 + n // 26)}{chr(65 + n % 26)}X3", price=float(n + 1)) for n in range(30)])
        m.add_all([listed("THIN3", price=900.0, liquidity=500.0), listed("LOSS3", price=10.0), listed("MINE3", price=6.5), listed("FUND11", kind="fii", price=90.0)])
        m.commit()
    forget_registry()
    db.add_all([statement(f"A{chr(65 + n // 26)}{chr(65 + n % 26)}X3") for n in range(30)])
    db.add_all([
        statement("THIN3"), statement("LOSS3", profit=-1.0), statement("MINE3"),
        CvmFiiCache(ticker="FUND11", cnpj="2", fund_name="F", reference_date="2026-11-01", vpa=100.0, dividend_yield_mensal_pct=0.9),
        CvmQuarterResult(ticker="MINE3", reference_date=date(2025, 9, 30), revenue=2.0, net_income=0.2),
        CvmQuarterResult(ticker="MINE3", reference_date=date(2026, 9, 30), revenue=3.0, net_income=0.3),
    ])
    db.commit()


def test_study_of_a_company_outside_the_portfolio(db, market):
    study = build_asset_study(db, "mine3")
    figures = {i.key: i for i in study.indicators}
    assert (study.price, study.source, study.from_catalog, study.asset_class) == (6.5, "CVM 2025", False, "acoes_br")
    assert (study.earnings_per_share, study.book_per_share, study.dividends_per_share) == (1.0, 5.0, 0.5)
    pe = figures["pe_ratio"]
    assert pe.value == 6.5 and pe.peers.count == 30  # neither the loss, nor what is hardly traded, nor itself
    assert pe.peers.better_than_pct == 80 and pe.peers.median == 15.5
    assert "roic_pct" not in figures and study.strengths == [] and study.growth_hint_pct is None
    assert [q.revenue_growth_pct for q in study.quarters] == [None, 50.0]


def test_a_loss_is_not_called_cheap(db, market):
    pe = next(i for i in build_asset_study(db, "LOSS3").indicators if i.key == "pe_ratio")
    assert pe.value < 0 and pe.peers is None


def test_study_uses_the_price_of_the_portfolio(db, market):
    db.add(Asset(ticker="MINE3", name="Minha", asset_class="acoes_br", currency="BRL", sector="Geral", target_score=5, last_price=7.0))
    db.commit()
    assert build_asset_study(db, "MINE3").price == 7.0


def test_fund_and_catalog_and_unknown(db, market):
    fund = build_asset_study(db, "FUND11")
    assert fund.asset_class == "fiis" and fund.fund_report.vpa == 100.0
    assert {i.key: i.value for i in fund.indicators} == {"pb_ratio": 0.9, "dividend_yield_pct": 10.8}
    foreign = build_asset_study(db, "VOO")
    assert foreign.from_catalog and foreign.price_from_catalog and foreign.currency == "USD"
    assert foreign.indicators and all(i.from_catalog and i.peers is None for i in foreign.indicators)
    for code in ("NADA3", "BTC", "TESOURO-SELIC"):
        assert build_asset_study(db, code).indicators == [], code


def test_crypto_with_the_code_of_an_etf(db, market):
    db.add(Asset(ticker="VOO", name="Token", asset_class="cripto", currency="USD", sector="Cripto", target_score=5, last_price=1.0))
    db.commit()
    assert build_asset_study(db, "VOO").indicators == []


def test_thesis_starts_unanswered_and_can_be_erased(client, db):
    db.add(Asset(ticker="WEGE3", name="WEG", asset_class="acoes_br", currency="BRL", sector="Geral", target_score=5, last_price=10.0, thesis_notes="antiga"))
    db.commit()
    first = client.get("/api/study/checklists").json()[0]
    assert (first["checklist_score"], first["reviewed"], first["moat_ok"], first["thesis_notes"]) == (0, False, False, "antiga")
    answers = {"moat_ok": True, "debt_ok": False, "valuation_ok": True, "governance_ok": False, "fit_ok": False, "fair_price": 12.0, "risks_notes": None}
    saved = client.put(f"/api/study/checklists/{first['asset_id']}", json={**answers, "thesis_notes": None}).json()
    assert (saved["checklist_score"], saved["reviewed"], saved["thesis_notes"], saved["margin_of_safety_pct"]) == (2, True, None, 20.0)
    client.put(f"/api/study/checklists/{first['asset_id']}", json={**answers, "thesis_notes": "nova"})
    kept = client.put(f"/api/study/checklists/{first['asset_id']}", json=answers).json()  # not sent: not changed
    assert kept["thesis_notes"] == "nova"
    assert db.query(StudyChecklist).count() == 1
    assert client.get("/api/study/assets/WEGE3").status_code == 200
