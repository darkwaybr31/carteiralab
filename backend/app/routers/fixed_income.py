from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import FixedIncomeCompareRequest, FixedIncomeCompareResponse, FixedIncomeReportOut
from app.services.fixed_income_tax import build_fixed_income_report, compare_offers

router = APIRouter(prefix="/api/fixed-income", tags=["Fixed income"])


@router.get("", response_model=FixedIncomeReportOut)
def get_fixed_income(db: Session = Depends(get_db)):
    return build_fixed_income_report(db)


@router.post("/compare", response_model=FixedIncomeCompareResponse)
def post_compare(payload: FixedIncomeCompareRequest, db: Session = Depends(get_db)):
    return compare_offers(db, payload)
