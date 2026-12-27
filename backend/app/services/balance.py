"""Chronological balance check shared by manual transactions and the B3 importer."""

from collections.abc import Iterable
from datetime import date, timedelta
import math

from sqlalchemy.orm import Session

from app.models import Asset, Transaction
from app.services.fixed_income import calculate_fixed_income_position
from app.services.market_data import get_indicators_dict
from app.services.rate_history import load_rate_history

SAME_DAY_ORDER = {"buy": 0, "split": 1, "bonus": 1}  # anything else (sell, dividend) comes last


class InsufficientBalanceError(ValueError):
    """A sale exceeds the position held on its date."""


def replay_key(tx) -> tuple:
    """Sort key used by every position replay; works for transactions and import rows."""
    return tx.trade_date, SAME_DAY_ORDER.get(tx.tx_type, 2)


def apply_to_quantity(quantity: float, tx_type: str, amount: float) -> float:
    """Return the share count after one transaction (``amount`` is the factor for splits)."""
    if tx_type in ("buy", "bonus"):
        return quantity + amount
    if tx_type == "split":
        return quantity * amount
    if tx_type == "sell":
        return max(0.0, quantity - amount)
    return quantity


def exceeds_balance(amount: float, quantity: float) -> bool:
    return amount > quantity + 1e-6


def validate_balance_sequence(db: Session, asset: Asset, transactions: Iterable[Transaction]) -> None:
    """Raise InsufficientBalanceError if any sale exceeds the position available at that moment."""
    ordered = sorted(transactions, key=lambda t: (*replay_key(t), t.id or 10**9))
    if asset.asset_class == "renda_fixa":
        _validate_fixed_income(db, asset, ordered)
        return

    quantity = 0.0
    for tx in ordered:
        if tx.tx_type == "sell" and exceeds_balance(tx.quantity, quantity):
            raise InsufficientBalanceError(
                f"Saldo insuficiente para vender {tx.quantity:g} de {asset.ticker} "
                f"em {tx.trade_date.isoformat()} (saldo disponível: {quantity:g})."
            )
        quantity = apply_to_quantity(quantity, tx.tx_type, tx.quantity)


def _validate_fixed_income(db: Session, asset: Asset, ordered: list[Transaction]) -> None:
    indicators, _, _ = get_indicators_dict(db)
    rates = load_rate_history(db, indicators["CDI_ANNUAL"], indicators["IPCA_ANNUAL"])
    so_far: list[Transaction] = []
    for tx in ordered:
        if tx.tx_type == "sell":
            _, _, available = calculate_fixed_income_position(
                asset=asset,
                transactions=so_far,
                cdi_annual=indicators["CDI_ANNUAL"],
                ipca_annual=indicators["IPCA_ANNUAL"],
                as_of=tx.trade_date,
                rates=rates,
            )
            redeemed = tx.quantity * tx.unit_price * tx.fx_rate
            if redeemed > available + 0.05:
                raise InsufficientBalanceError(
                    f"Saldo insuficiente para resgatar R$ {redeemed:.2f} de {asset.ticker} "
                    f"em {tx.trade_date.isoformat()} (valor disponível na curva: R$ {available:.2f})."
                )
        so_far.append(tx)


def effective_date(day: date, last: date) -> date:
    """Weekend transactions take effect on the next weekday of the timeline."""
    if day.weekday() >= 5:
        day += timedelta(days=7 - day.weekday())
    return min(day, last)


def share_adjustments(asset: Asset, last: date) -> list[tuple[date, float]]:
    """(effective date, factor) of each split and bonus: how many shares one old share became."""
    adjustments: list[tuple[date, float]] = []
    quantity = 0.0
    for tx in sorted(asset.transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        after = apply_to_quantity(quantity, tx.tx_type, tx.quantity)
        if tx.tx_type in ("split", "bonus") and quantity > 1e-9 and after > 1e-9:
            adjustments.append((effective_date(tx.trade_date, last), after / quantity))
        quantity = after
    return adjustments


def factor_between(adjustments: list[tuple[date, float]], after: date, until: date) -> float:
    return math.prod(f for day, f in adjustments if after < day <= until)
