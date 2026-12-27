"""Monthly tax closing: tax withheld by brokers and DARF payments."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import TaxPayment, TaxWithholding
from app.schemas import YEAR_MONTH_PATTERN, LateChargesOut, TaxPaymentCreate, TaxPaymentOut, TaxWithholdingUpdate
from app.services.fiscal import last_business_day_of_next_month
from app.services.market_data import get_indicators_dict
from app.services.rate_history import load_rate_history
from app.services.tax_closing import load_late_charges

router = APIRouter(prefix="/api/taxes", tags=["Taxes"])

YearMonth = Annotated[str, Path(pattern=YEAR_MONTH_PATTERN)]


def _reject_future_month(month: str) -> None:
    if month > date.today().strftime("%Y-%m"):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="O mês não pode ser futuro.")


@router.put("/withholding/{month}", status_code=status.HTTP_204_NO_CONTENT)
def put_withholding(month: YearMonth, payload: TaxWithholdingUpdate, db: Session = Depends(get_db)):
    _reject_future_month(month)
    row = db.get(TaxWithholding, month) or TaxWithholding(month=month)
    row.common_brl = round(payload.common_brl, 2)
    row.day_trade_brl = round(payload.day_trade_brl, 2)
    db.add(row)
    db.commit()


@router.delete("/withholding/{month}", status_code=status.HTTP_204_NO_CONTENT)
def delete_withholding(month: YearMonth, db: Session = Depends(get_db)):
    row = db.get(TaxWithholding, month)
    if row is not None:
        db.delete(row)
        db.commit()


@router.post("/payments", response_model=TaxPaymentOut, status_code=status.HTTP_201_CREATED)
def post_payment(payload: TaxPaymentCreate, db: Session = Depends(get_db)):
    _reject_future_month(payload.month)
    if payload.paid_on > date.today():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="A data do pagamento não pode ser futura.")
    if payload.paid_on < date.fromisoformat(f"{payload.month}-01"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="O pagamento não pode ser anterior ao mês apurado."
        )
    row = TaxPayment(**payload.model_dump())
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_payment(payment_id: int, db: Session = Depends(get_db)):
    row = db.get(TaxPayment, payment_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pagamento não encontrado.")
    db.delete(row)
    db.commit()


@router.get("/late-charges/{month}", response_model=LateChargesOut)
def get_late_charges(
    month: YearMonth,
    paid_on: date = Query(...),
    principal: float = Query(..., gt=0, le=1e12),
    db: Session = Depends(get_db),
):
    """Estimated fine and interest of the DARF of ``month`` when paid on ``paid_on``."""
    indicators, _, _ = get_indicators_dict(db)
    rates = load_rate_history(db, indicators["CDI_ANNUAL"], indicators["IPCA_ANNUAL"])
    return load_late_charges(db, rates).compute(principal, last_business_day_of_next_month(month), paid_on)
