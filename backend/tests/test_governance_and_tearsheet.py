"""Tests for Wave 5: Governance (IPS & Compliance Audit, Decision Journal, Smart Alerts & Tear-Sheet HTML)."""

from datetime import date, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.services.seed import seed_sample_portfolio


def _make_seeded_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    seed_sample_portfolio(db, force=True)
    return db


def test_ips_journal_alerts_and_tearsheet_end_to_end():
    db = _make_seeded_db()

    def _override_db():
        yield db

    app.dependency_overrides[get_db] = _override_db
    try:
        client = TestClient(app)

        # 1) IPS default + tightening max_single_asset_pct to 5% must detect a breach
        r_ips = client.get("/api/governance/ips")
        assert r_ips.status_code == 200
        ips_data = r_ips.json()
        assert len(ips_data["checks"]) >= 4
        assert 0 <= ips_data["adherence_score_pct"] <= 100

        r_put = client.put(
            "/api/governance/ips",
            json={
                "investor_profile": "moderado",
                "horizon_years": 20,
                "monthly_contribution_goal_brl": 4000.0,
                "emergency_fund_months": 6,
                "max_single_asset_pct": 5.0,
                "max_sector_pct": 30.0,
                "min_usd_exposure_pct": 15.0,
                "min_quality_score": 5.0,
                "rebalance_band_pp": 5.0,
                "sell_criteria": "Vender apenas se perder fundamentos ou exceder risco.",
                "mission_statement": "Acumular patrimônio produtivo com <script>alert(1)</script> disciplina.",
            },
        )
        assert r_put.status_code == 200
        updated_ips = r_put.json()
        max_asset_check = next(c for c in updated_ips["checks"] if c["rule_key"] == "max_single_asset")
        assert max_asset_check["status"] == "breach"

        # 2) Decision Journal Pre-Mortem -> Post-Mortem + return since decision
        past_review = (date.today() - timedelta(days=5)).isoformat()
        r_j = client.post(
            "/api/governance/journal",
            json={
                "ticker": "WEGE3",
                "action": "compra",
                "decision_date": "2025-01-10",
                "price_at_decision": 40.0,
                "conviction": 5,
                "thesis_rationale": "ROIC acima de 30% e receita dolarizada.",
                "premortem_risks": "Perda de margem EBITDA abaixo de 16%.",
                "review_date": past_review,
            },
        )
        assert r_j.status_code == 201
        entry = r_j.json()
        assert entry["ticker"] == "WEGE3"
        assert entry["review_due"] is True
        assert entry["return_since_decision_pct"] is not None

        r_patch = client.patch(
            f"/api/governance/journal/{entry['id']}",
            json={"postmortem_outcome": "acerto", "postmortem_notes": "Tese confirmada no balanço."},
        )
        assert r_patch.status_code == 200
        assert r_patch.json()["postmortem_outcome"] == "acerto"
        assert r_patch.json()["review_due"] is False

        # 3) Smart Alerts: price_below threshold 9999 on WEGE3 must trigger immediately
        r_al = client.post(
            "/api/governance/alerts",
            json={
                "ticker": "WEGE3",
                "rule_type": "price_below",
                "threshold": 9999.0,
                "label": "WEGE3 abaixo de R$ 9999",
            },
        )
        assert r_al.status_code == 201
        al = r_al.json()
        assert al["triggered"] is True

        r_tog = client.patch(f"/api/governance/alerts/{al['id']}/toggle")
        assert r_tog.status_code == 200
        assert r_tog.json()["is_active"] is False
        assert r_tog.json()["triggered"] is False

        # 4) Standalone Tear-Sheet HTML/PDF export must escape user HTML safely (anti-XSS)
        r_ts = client.get("/api/governance/tearsheet")
        assert r_ts.status_code == 200
        assert "text/html" in r_ts.headers["content-type"]
        body = r_ts.text
        assert "CarteiraLab — Tear-Sheet Institucional" in body
        assert "Stress Testing" in body
        assert "<script>alert(1)</script>" not in body
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body
    finally:
        app.dependency_overrides.pop(get_db, None)
