from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import BrokerFillRequest, BrokerRenameRequest, BrokerReportOut
from app.services.brokers import build_broker_report, fill_missing_brokers, rename_broker

router = APIRouter(prefix="/api/brokers", tags=["Brokers"])


@router.get("", response_model=BrokerReportOut)
def get_brokers(db: Session = Depends(get_db)):
    return build_broker_report(db)


@router.post("/fill")
def post_fill(payload: BrokerFillRequest, db: Session = Depends(get_db)) -> dict[str, int]:
    return {"updated": fill_missing_brokers(db, payload)}


@router.post("/rename")
def post_rename(payload: BrokerRenameRequest, db: Session = Depends(get_db)) -> dict[str, int]:
    updated = rename_broker(db, payload.old, payload.new)
    if updated == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Corretora não encontrada.")
    return {"updated": updated}
