from datetime import date, datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Asset, Transaction
from app.schemas import (
    B3ImportCommitRequest,
    B3ImportCommitResponse,
    B3ImportPreviewRequest,
    B3ImportPreviewResponse,
    B3ReconciliationOut,
    B3ReconciliationRequest,
    TransactionCreate,
    TransactionOut,
    TransactionUpdate,
)
from app.services.balance import InsufficientBalanceError, validate_balance_sequence
from app.services.b3_importer import (
    commit_b3_import,
    decode_b3_preview_payload,
    preview_b3_import,
)
from app.services.brokers import broker_names, known_broker
from app.services.b3_reconciliation import reconcile_b3_position
from app.services.price_check import price_warnings

router = APIRouter(prefix="/api/transactions", tags=["Transactions"])


def _validate_balance(db: Session, asset: Asset, transactions: list[Transaction]) -> None:
    try:
        validate_balance_sequence(db, asset, transactions)
    except InsufficientBalanceError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


def _serialize_tx(tx: Transaction, price_warning: str | None = None) -> TransactionOut:
    if tx.tx_type == "split":
        total_native = 0.0
    elif tx.tx_type == "bonus":
        total_native = tx.quantity * max(0.0, tx.unit_price)
    else:
        total_native = tx.quantity * tx.unit_price + (tx.fees if tx.tx_type == "buy" else -tx.fees if tx.tx_type in ("sell", "jcp") else 0.0)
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
        broker=tx.broker,
        price_warning=price_warning,
    )


def _validate_rules(asset: Asset, payload: TransactionUpdate) -> None:
    if payload.trade_date > date.today():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="A data da transação não pode ser futura.",
        )

    if payload.tx_type == "jcp":
        if asset.asset_class != "acoes_br":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="JCP só se aplica a ações brasileiras. Use Provento / Dividendo para os demais ativos.",
            )
        if payload.fees > payload.quantity * payload.unit_price:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="O IR retido não pode ser maior que o valor bruto do JCP.",
            )


@router.get("", response_model=list[TransactionOut])
def list_transactions(db: Session = Depends(get_db)):
    rows = (
        db.query(Transaction)
        .options(joinedload(Transaction.asset))
        .order_by(Transaction.trade_date.desc(), Transaction.id.desc())
        .all()
    )
    warnings = price_warnings(db, rows)
    return [_serialize_tx(tx, warnings.get(tx.id)) for tx in rows]


@router.post("", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def create_transaction(payload: TransactionCreate, db: Session = Depends(get_db)):
    asset = db.get(Asset, payload.asset_id)
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ativo não encontrado.")

    _validate_rules(asset, payload)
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
        broker=known_broker(payload.broker, broker_names(db)),
    )
    # A reverse split dated before an existing sale can also leave that sale uncovered.
    if payload.tx_type in ("sell", "split"):
        existing_txs = (
            db.query(Transaction)
            .filter(Transaction.asset_id == asset.id)
            .all()
        )
        _validate_balance(db, asset, [*existing_txs, tx])

    db.add(tx)

    # Set initial price from first buy if asset does not have a quote yet
    if payload.tx_type == "buy" and asset.asset_class != "renda_fixa" and (asset.last_price is None or asset.last_price <= 0):
        asset.last_price = payload.unit_price
        asset.price_source = "manual"
        asset.price_updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(tx)
    tx.asset = asset
    return _serialize_tx(tx, price_warnings(db, [tx]).get(tx.id))


@router.put("/{tx_id}", response_model=TransactionOut)
def update_transaction(tx_id: int, payload: TransactionUpdate, db: Session = Depends(get_db)):
    """Replace every field of a transaction except its asset."""
    tx = db.get(Transaction, tx_id)
    if not tx:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transação não encontrada.")
    asset = tx.asset
    _validate_rules(asset, payload)

    values = payload.model_dump()
    values["broker"] = known_broker(payload.broker, broker_names(db))
    if asset.currency == "BRL":
        values["fx_rate"] = 1.0
    changes_position = any(getattr(tx, key) != value for key, value in values.items() if key not in ("notes", "fees", "broker"))
    for key, value in values.items():
        setattr(tx, key, value)
    if changes_position:
        try:
            _validate_balance(db, asset, list(asset.transactions))
        except HTTPException:
            db.rollback()
            raise

    db.commit()
    db.refresh(tx)
    return _serialize_tx(tx, price_warnings(db, [tx]).get(tx.id))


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
            _validate_balance(db, asset, remaining)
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


@router.post("/reconcile-b3", response_model=B3ReconciliationOut)
def post_reconcile_b3(payload: B3ReconciliationRequest, db: Session = Depends(get_db)):
    """Compare the B3 position statement with the portfolio, without changing anything."""
    try:
        raw_bytes = decode_b3_preview_payload(payload.filename, payload.content_base64, None)
        return reconcile_b3_position(db, payload.filename, raw_bytes, payload.reference_date)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post("/import-b3/commit", response_model=B3ImportCommitResponse)
def post_import_b3_commit(payload: B3ImportCommitRequest, db: Session = Depends(get_db)):
    try:
        return commit_b3_import(db, payload)
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
