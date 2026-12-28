from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import AnnouncementCategoryLiteral, AnnouncementsOut, QuarterResultOut
from app.services.cvm_announcements import list_announcements, sync_announcements
from app.services.cvm_quarterly import get_quarter

router = APIRouter(prefix="/api/cvm", tags=["CVM documents"])


@router.get("/announcements", response_model=AnnouncementsOut)
def get_announcements(
    ticker: str | None = Query(default=None, max_length=24),
    category: AnnouncementCategoryLiteral | None = Query(default=None),
    only_portfolio: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=300),
    db: Session = Depends(get_db),
):
    return list_announcements(db, ticker=ticker, category=category, only_portfolio=only_portfolio, limit=limit)


@router.post("/announcements/sync")
def post_sync_announcements(db: Session = Depends(get_db)) -> dict[str, int]:
    try:
        return {"new": sync_announcements(db)}
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY, detail="A CVM não respondeu. Tente de novo em alguns minutos."
        ) from None


@router.get("/quarter/{ticker}", response_model=QuarterResultOut | None)
def get_last_quarter(ticker: str, db: Session = Depends(get_db)):
    return get_quarter(db, ticker)
