from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Asset
from app.schemas import (
    AssetStudyOut,
    CvmFiiOfficialOut,
    CvmSyncRequest,
    CvmSyncResponse,
    CvmSyncStatusOut,
    ScreenerItem,
    StudyChecklistItemOut,
    StudyChecklistUpdate,
    TickerLookupRequest,
    TickerLookupResponse,
    ValuationRequest,
    ValuationResponse,
)
from app.services.asset_study import build_asset_study
from app.services.cvm_data import (
    get_cached_cvm_fii,
    get_cvm_sync_status,
    sync_cvm_open_data,
)
from app.services.screener import (
    calculate_fundamental_valuation,
    list_screener_items,
    list_study_checklists,
    lookup_ticker_live,
    upsert_study_checklist,
)

router = APIRouter(prefix="/api/study", tags=["Study & Screener"])


@router.get("/screener", response_model=list[ScreenerItem])
def get_screener(db: Session = Depends(get_db)):
    return list_screener_items(db)


@router.get("/assets/{ticker}", response_model=AssetStudyOut)
def get_asset_study(ticker: str, db: Session = Depends(get_db)):
    return build_asset_study(db, ticker)


@router.post("/valuation", response_model=ValuationResponse)
def post_valuation(payload: ValuationRequest):
    return calculate_fundamental_valuation(payload)


@router.post("/lookup", response_model=TickerLookupResponse)
def post_lookup(payload: TickerLookupRequest):
    return lookup_ticker_live(payload)


@router.get("/checklists", response_model=list[StudyChecklistItemOut])
def get_checklists(db: Session = Depends(get_db)):
    return list_study_checklists(db)


@router.put("/checklists/{asset_id}", response_model=StudyChecklistItemOut)
def put_checklist(
    asset_id: int,
    payload: StudyChecklistUpdate,
    db: Session = Depends(get_db),
):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ativo não encontrado.")
    return upsert_study_checklist(db, asset, payload)


@router.get("/cvm/status", response_model=CvmSyncStatusOut)
def get_cvm_status(db: Session = Depends(get_db)):
    return get_cvm_sync_status(db)


@router.post("/cvm/sync", response_model=CvmSyncResponse)
def post_cvm_sync(payload: CvmSyncRequest | None = None, db: Session = Depends(get_db)):
    req = payload or CvmSyncRequest()
    return sync_cvm_open_data(
        db=db,
        tickers=req.tickers,
        years=req.years,
        include_dfp=req.include_dfp,
        include_fiis=req.include_fiis,
    )


@router.get("/cvm/fii/{ticker}", response_model=CvmFiiOfficialOut | None)
def get_cvm_fii_detail(ticker: str, db: Session = Depends(get_db)):
    return get_cached_cvm_fii(db, ticker)
