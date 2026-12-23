from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Asset, Transaction
from app.schemas import (
    B3ImportCommitRequest,
    B3ImportCommitResponse,
    B3ImportPreviewRequest,
    B3ImportPreviewResponse,
    TransactionCreate,
    TransactionOut,
)
from app.services.b3_importer import (
    commit_b3_import,
    decode_b3_preview_payload,
    preview_b3_import,
)
from app.services.fixed_income import calculate_fixed_income_position
from app.services.market_data import get_indicators_dict

router = APIRouter(prefix="/api/transactions", tags=["Transactions"])


def _validate_asset_balance_sequence(
    db: Session,
    asset: Asset,
    candidate_txs: list[Transaction],
) -> None:
    """Ensure no sell exceeds available position at any point in chronological order."""
    ordered = sorted(
        candidate_txs,
        key=lambda t: (
            t.trade_date,
            0 if t.tx_type == "buy" else 1 if t.tx_type in ("split", "bonus") else 2,
            t.id or 10**9,
        ),
    )
    if asset.asset_class == "renda_fixa":
        ind_values, _, _ = get_indicators_dict(db)
        cdi_ann = ind_values["CDI_ANNUAL"]
        ipca_ann = ind_values["IPCA_ANNUAL"]
        so_far: list[Transaction] = []
        for tx in ordered:
            if tx.tx_type == "sell":
                _, _, cur_val = calculate_fixed_income_position(
                    asset=asset,
                    transactions=so_far,
                    cdi_annual=cdi_ann,
                    ipca_annual=ipca_ann,
                    as_of=tx.trade_date,
                )
                redeem_brl = (tx.quantity * tx.unit_price) * tx.fx_rate
                if redeem_brl > cur_val + 0.05:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                        detail=(
                            f"Saldo insuficiente para resgatar R$ {redeem_brl:.2f} de {asset.ticker} "
                            f"em {tx.trade_date.isoformat()} (valor disponível na curva: R$ {cur_val:.2f})."
                        ),
                    )
            so_far.append(tx)
        return

    qty = 0.0
    for tx in ordered:
        if tx.tx_type == "buy":
            qty += tx.quantity
        elif tx.tx_type == "split" and qty > 1e-9 and tx.quantity > 0:
            qty *= tx.quantity
        elif tx.tx_type == "bonus" and tx.quantity > 0:
            qty += tx.quantity
        elif tx.tx_type == "sell":
            if tx.quantity > qty + 1e-6:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        f"Saldo insuficiente para vender {tx.quantity:g} de {asset.ticker} "
                        f"em {tx.trade_date.isoformat()} (saldo disponível: {max(0.0, qty):g})."
                    ),
                )
            qty = max(0.0, qty - tx.quantity)


def _serialize_tx(tx: Transaction) -> TransactionOut:
    if tx.tx_type == "split":
        total_native = 0.0
    elif tx.tx_type == "bonus":
        total_native = tx.quantity * max(0.0, tx.unit_price)
    else:
        total_native = tx.quantity * tx.unit_price + (tx.fees if tx.tx_type == "buy" else -tx.fees if tx.tx_type == "sell" else 0.0)
    total_brl = total_native * tx.fx_rate
    return TransactionOut(
        id=tx.id,
        asset_id=tx.asset_id,
        ticker=tx.asset.ticker,
        asset_name=tx.asset.name,
        asset_class=tx.asset.asset_class,
        currency=tx.asset.currency,
        tx_type=tx.tx_type,
        trade_date=tx.trade_date,
        quantity=tx.quantity,
        unit_price=tx.unit_price,
        fees=tx.fees,
        fx_rate=tx.fx_rate,
        total_native=round(total_native, 2),
        total_brl=round(total_brl, 2),
        notes=tx.notes,
    )


@router.get("", response_model=list[TransactionOut])
def list_transactions(db: Session = Depends(get_db)):
    rows = (
        db.query(Transaction)
        .options(joinedload(Transaction.asset))
        .order_by(Transaction.trade_date.desc(), Transaction.id.desc())
        .all()
    )
    return [_serialize_tx(tx) for tx in rows]


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def create_transaction(payload: TransactionCreate, db: Session = Depends(get_db)):
    asset = db.get(Asset, payload.asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ativo não encontrado.")

    fx_rate = 1.0 if asset.currency == "BRL" else payload.fx_rate
    tx = Transaction(
        asset_id=asset.id,
        tx_type=payload.tx_type,
        trade_date=payload.trade_date,
        quantity=payload.quantity,
        unit_price=payload.unit_price,
        fees=payload.fees,
        fx_rate=fx_rate,
        notes=payload.notes,
    )
    if payload.tx_type == "sell":
        existing_txs = (
            db.query(Transaction)
            .filter(Transaction.asset_id == asset.id)
            .all()
        )
        _validate_asset_balance_sequence(db, asset, [*existing_txs, tx])

    db.add(tx)

    # Set initial price from first buy if asset does not have a quote yet
    if payload.tx_type == "buy" and asset.asset_class != "renda_fixa" and (asset.last_price is None or asset.last_price <= 0):
        asset.last_price = payload.unit_price
        asset.price_source = "manual"
        asset.price_updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(tx)
    tx.asset = asset
    return _serialize_tx(tx)


@router.delete("/{tx_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(tx_id: int, db: Session = Depends(get_db)):
    tx = db.get(Transaction, tx_id)
    if not tx:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transação não encontrada.")
    if tx.tx_type in ("buy", "split", "bonus"):
        asset = db.get(Asset, tx.asset_id)
        if asset is not None:
            remaining = (
                db.query(Transaction)
                .filter(Transaction.asset_id == tx.asset_id, Transaction.id != tx.id)
                .all()
            )
            _validate_asset_balance_sequence(db, asset, remaining)
    db.delete(tx)
    db.commit()


@router.post("/import-b3/preview", response_model=B3ImportPreviewResponse)
def post_import_b3_preview(payload: B3ImportPreviewRequest, db: Session = Depends(get_db)):
    try:
        raw_bytes = decode_b3_preview_payload(
            payload.filename,
            payload.content_base64,
            payload.content_text,
        )
        return preview_b3_import(db, payload.filename, raw_bytes)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post("/import-b3/commit", response_model=B3ImportCommitResponse)
def post_import_b3_commit(payload: B3ImportCommitRequest, db: Session = Depends(get_db)):
    return commit_b3_import(db, payload)
