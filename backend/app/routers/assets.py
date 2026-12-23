from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Asset
from app.schemas import AssetCreate, AssetOut, AssetUpdate
from app.services.market_data import infer_yahoo_symbol

router = APIRouter(prefix="/api/assets", tags=["Assets"])


@router.get("", response_model=list[AssetOut])
def list_assets(db: Session = Depends(get_db)):
    return db.query(Asset).order_by(Asset.asset_class, Asset.ticker).all()


@router.post("", response_model=AssetOut, status_code=status.HTTP_201_CREATED)
def create_asset(payload: AssetCreate, db: Session = Depends(get_db)):
    ticker = payload.ticker.strip().upper()
    existing = db.query(Asset).filter(Asset.ticker == ticker).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ativo com ticker '{ticker}' já existe.",
        )

    yahoo_symbol = (
        payload.yahoo_symbol.strip().upper()
        if payload.yahoo_symbol
        else infer_yahoo_symbol(ticker, payload.asset_class)
    )

    now = datetime.now(timezone.utc)
    asset = Asset(
        ticker=ticker,
        yahoo_symbol=yahoo_symbol,
        name=payload.name.strip(),
        asset_class=payload.asset_class,
        currency=payload.currency,
        sector=payload.sector.strip() or "Geral",
        target_score=payload.target_score,
        thesis_notes=payload.thesis_notes,
        rf_indexer=payload.rf_indexer if payload.asset_class == "renda_fixa" else None,
        rf_rate=payload.rf_rate if payload.asset_class == "renda_fixa" else None,
        rf_maturity_date=payload.rf_maturity_date if payload.asset_class == "renda_fixa" else None,
        last_price=payload.last_price if payload.last_price is not None else (1.0 if payload.asset_class == "renda_fixa" else None),
        price_updated_at=now if payload.last_price is not None else None,
        price_source="calculated" if payload.asset_class == "renda_fixa" else ("manual" if payload.last_price is not None else "seed"),
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return asset


@router.patch("/{asset_id}", response_model=AssetOut)
def update_asset(asset_id: int, payload: AssetUpdate, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ativo não encontrado.")

    data = payload.model_dump(exclude_unset=True)
    if "last_price" in data and data["last_price"] is not None:
        asset.last_price = data.pop("last_price")
        asset.price_source = "manual"
        asset.price_updated_at = datetime.now(timezone.utc)

    for key, value in data.items():
        setattr(asset, key, value)

    db.commit()
    db.refresh(asset)
    return asset


@router.delete("/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_asset(asset_id: int, db: Session = Depends(get_db)):
    asset = db.get(Asset, asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ativo não encontrado.")
    db.delete(asset)
    db.commit()
