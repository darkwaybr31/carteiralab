from datetime import datetime, timezone
import sqlite3
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AllocationTarget, Asset
from app.schemas import (
    AllocationTargetItem,
    AllocationTargetsUpdate,
    DividendsSummaryResponse,
    HomeOut,
    MarketIndicatorsOut,
    MissingCorporateEventOut,
    PerformanceResponse,
    PortfolioSummaryOut,
    PulseOut,
    QuantLabResponse,
    QuoteRefreshResponse,
    RebalanceRequest,
    RebalanceResponse,
    RiskAnalysisResponse,
    SimulationRequest,
    SimulationResponse,
    TaxReportResponse,
)
from app.services.backup import BackupError, create_session_backup
from app.services.cvm_announcements import sync_announcements
from app.services.corporate_events import dismiss_event, list_missing_events
from app.services.dividends import build_dividends_summary
from app.services.home import build_home
from app.services.market_data import get_indicators_dict, list_stale_indicators, refresh_market_data
from app.services.performance import build_portfolio_performance
from app.services.pulse import build_pulse
from app.services.portfolio import build_portfolio_summary, ensure_default_targets
from app.services.quant_lab import build_quant_lab
from app.services.rebalancer import simulate_rebalance
from app.services.risk import build_risk_analysis
from app.services.seed import seed_sample_portfolio
from app.services.simulator import run_long_term_simulation
from app.services.taxes_br import build_tax_report

router = APIRouter(prefix="/api/portfolio", tags=["Portfolio"])


@router.get("/summary", response_model=PortfolioSummaryOut)
def get_portfolio_summary(db: Session = Depends(get_db)):
    return build_portfolio_summary(db)


@router.get("/home", response_model=HomeOut)
def get_home(db: Session = Depends(get_db)):
    return build_home(db)


@router.get("/pulse", response_model=PulseOut)
def get_pulse(db: Session = Depends(get_db)):
    return build_pulse(db)


@router.get("/targets", response_model=list[AllocationTargetItem])
def get_allocation_targets(db: Session = Depends(get_db)):
    targets = ensure_default_targets(db)
    return [
        AllocationTargetItem(
            asset_class=row.asset_class,
            label=row.label,
            target_pct=row.target_pct,
            color=row.color,
        )
        for row in targets.values()
    ]


@router.put("/targets", response_model=list[AllocationTargetItem])
def update_allocation_targets(payload: AllocationTargetsUpdate, db: Session = Depends(get_db)):
    total_pct = round(sum(item.target_pct for item in payload.targets), 2)
    if abs(total_pct - 100.0) > 0.05:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"A soma das metas por classe deve ser 100% (atual: {total_pct}%).",
        )

    ensure_default_targets(db)
    for item in payload.targets:
        row = db.get(AllocationTarget, item.asset_class)
        if row:
            row.target_pct = round(item.target_pct, 2)
            row.label = item.label
            row.color = item.color
    db.commit()
    return get_allocation_targets(db)


@router.post("/rebalance", response_model=RebalanceResponse)
def post_rebalance(payload: RebalanceRequest, db: Session = Depends(get_db)):
    summary = build_portfolio_summary(db)
    return simulate_rebalance(summary, payload)


@router.get("/performance", response_model=PerformanceResponse)
def get_portfolio_performance(
    period: Literal["3m", "6m", "1y", "ytd", "all"] = Query(default="all"),
    db: Session = Depends(get_db),
):
    return build_portfolio_performance(db, period=period)


@router.get("/dividends", response_model=DividendsSummaryResponse)
def get_portfolio_dividends(db: Session = Depends(get_db)):
    return build_dividends_summary(db)


@router.get("/taxes", response_model=TaxReportResponse)
def get_portfolio_taxes(
    year: int | None = Query(default=None, ge=2015, le=2040),
    crypto_custody: Literal["nacional", "exterior"] = Query(default="nacional"),
    db: Session = Depends(get_db),
):
    return build_tax_report(db, year=year, crypto_custody=crypto_custody)


@router.get("/risk", response_model=RiskAnalysisResponse)
def get_portfolio_risk(
    period: Literal["6m", "1y", "all"] = Query(default="all"),
    db: Session = Depends(get_db),
):
    return build_risk_analysis(db, period=period)


@router.get("/quant-lab", response_model=QuantLabResponse)
def get_portfolio_quant_lab(
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return build_quant_lab(db, api_url=api_url)


@router.post("/simulate", response_model=SimulationResponse)
def post_simulate(payload: SimulationRequest):
    return run_long_term_simulation(payload)


@router.post("/refresh-quotes", response_model=QuoteRefreshResponse)
def post_refresh_quotes(
    include_history: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    started_at = datetime.now(timezone.utc)
    updated, failed, history_saved = refresh_market_data(db, include_history=include_history)
    unanswered = list_stale_indicators(db, started_at)
    try:
        sync_announcements(db)
    except Exception:
        db.rollback()
        unanswered.append("comunicados da CVM")
    values, sources, latest = get_indicators_dict(db)
    return QuoteRefreshResponse(
        updated_assets=updated,
        failed_assets=failed,
        failed_sources=unanswered,
        history_points_saved=history_saved,
        indicators=MarketIndicatorsOut(
            usd_brl=round(values["USD_BRL"], 4),
            cdi_annual=round(values["CDI_ANNUAL"], 2),
            ipca_annual=round(values["IPCA_ANNUAL"], 2),
            sources=sources,
            updated_at=latest,
        ),
    )


@router.get("/corporate-events", response_model=list[MissingCorporateEventOut])
def get_missing_corporate_events(db: Session = Depends(get_db)):
    return list_missing_events(db)


@router.post("/corporate-events/{event_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT)
def post_dismiss_corporate_event(event_id: int, db: Session = Depends(get_db)):
    if not dismiss_event(db, event_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evento não encontrado.")


@router.post("/seed")
def post_seed(force: bool = Query(default=False), db: Session = Depends(get_db)):
    backup_name: str | None = None
    if force and db.query(Asset.id).first() is not None:
        try:
            backup_name = create_session_backup(db, "antes-exemplo").name
        except (BackupError, OSError, sqlite3.Error) as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Não foi possível salvar o backup; a carteira atual foi mantida.",
            ) from exc
    seeded = seed_sample_portfolio(db, force=force)
    return {"seeded": seeded, "backup": backup_name}
