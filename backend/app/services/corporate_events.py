"""Splits and bonus shares published by the quote provider but missing from the transactions.

Quotes come already adjusted for these events, so an unrecorded one shows up as a loss that never happened.
"""

from datetime import date, timedelta
import math

from sqlalchemy.orm import Session, selectinload

from app.models import Asset, SplitEvent
from app.schemas import MissingCorporateEventOut
from app.services.balance import apply_to_quantity, replay_key
from app.services.market_data import infer_yahoo_symbol

# B3 credits the new shares after the ex-date, sometimes weeks later
RECORDED_BEFORE = timedelta(days=10)
RECORDED_AFTER = timedelta(days=60)


def _quantity_before(asset: Asset, day: date) -> float:
    quantity = 0.0
    for tx in sorted(asset.transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        if tx.trade_date >= day:
            break
        quantity = apply_to_quantity(quantity, tx.tx_type, tx.quantity)
    return quantity


def _is_recorded(event: SplitEvent, recorded: list) -> bool:
    """Match each recorded split or bonus to one event; the match is consumed."""
    for tx in recorded:
        near = event.event_date - RECORDED_BEFORE <= tx.trade_date <= event.event_date + RECORDED_AFTER
        increases = tx.tx_type == "bonus" or tx.quantity > 1.0
        if near and increases == (event.factor > 1.0):
            recorded.remove(tx)
            return True
    return False


def list_missing_events(db: Session) -> list[MissingCorporateEventOut]:
    events: dict[str, list[SplitEvent]] = {}
    for event in db.query(SplitEvent).order_by(SplitEvent.event_date).all():
        events.setdefault(event.symbol, []).append(event)
    if not events:
        return []

    out: list[MissingCorporateEventOut] = []
    for asset in db.query(Asset).options(selectinload(Asset.transactions)).order_by(Asset.ticker).all():
        symbol = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency)
        recorded = [t for t in asset.transactions if t.tx_type in ("split", "bonus")]
        for event in events.get(symbol or "", []):
            held = _quantity_before(asset, event.event_date)
            if held <= 1e-9 or _is_recorded(event, recorded) or event.dismissed:
                continue
            # Bonus shares raise the acquisition cost by the value the company assigns; splits never do
            is_bonus = 1.0 < event.factor < 2.0 and asset.currency == "BRL"
            new_shares = math.floor(held * (event.factor - 1.0) + 1e-6)
            if is_bonus and new_shares < 1:
                continue  # only a fraction, which B3 pays in cash
            out.append(
                MissingCorporateEventOut(
                    id=event.id,
                    asset_id=asset.id,
                    ticker=asset.ticker,
                    event_date=event.event_date,
                    factor=event.factor,
                    quantity_before=round(held, 8),
                    suggested_type="bonus" if is_bonus else "split",
                    suggested_quantity=float(new_shares) if is_bonus else event.factor,
                )
            )
    return out


def dismiss_event(db: Session, event_id: int) -> bool:
    event = db.get(SplitEvent, event_id)
    if event is None:
        return False
    event.dismissed = True
    db.commit()
    return True
