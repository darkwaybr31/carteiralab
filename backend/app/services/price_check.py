"""Compares the price typed in a trade with the market quote of that day."""

from bisect import bisect_right
from collections.abc import Iterable
from datetime import date, timedelta
import math

from sqlalchemy.orm import Session

from app.models import HistoricalPrice, SplitEvent, Transaction
from app.services.fiscal import fmt_number
from app.services.market_data import infer_yahoo_symbol

MAX_DEVIATION = 0.25
MAX_QUOTE_AGE = timedelta(days=5)


def price_warnings(db: Session, transactions: Iterable[Transaction]) -> dict[int, str]:
    """Warning per transaction id, for purchases and sales more than 25% away from the close."""
    by_symbol: dict[str, list[Transaction]] = {}
    for tx in transactions:
        asset = tx.asset
        if tx.tx_type in ("buy", "sell") and tx.unit_price > 0 and asset.asset_class != "renda_fixa":
            symbol = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency)
            if symbol:
                by_symbol.setdefault(symbol, []).append(tx)

    out: dict[int, str] = {}
    for symbol, trades in by_symbol.items():
        first = min(t.trade_date for t in trades) - MAX_QUOTE_AGE
        rows = (
            db.query(HistoricalPrice.price_date, HistoricalPrice.close_price)
            .filter(HistoricalPrice.symbol == symbol, HistoricalPrice.price_date >= first)
            .order_by(HistoricalPrice.price_date)
            .all()
        )
        if not rows:
            continue
        days = [d for d, _ in rows]
        splits = db.query(SplitEvent.event_date, SplitEvent.factor).filter(SplitEvent.symbol == symbol).all()
        for tx in trades:
            index = bisect_right(days, tx.trade_date) - 1
            if index < 0 or tx.trade_date - days[index] > MAX_QUOTE_AGE:
                continue
            # Closes are adjusted for later splits; the price paid was not
            market = rows[index][1] * math.prod(f for d, f in splits if tx.trade_date < d <= days[-1])
            if abs(tx.unit_price / market - 1.0) > MAX_DEVIATION:
                out[tx.id] = _message(tx, market, days[index])
    return out


def _message(tx: Transaction, market: float, day: date) -> str:
    prefix = "US$" if tx.asset.currency == "USD" else "R$"
    return (
        f"Preço lançado: {prefix} {fmt_number(tx.unit_price)}. "
        f"Cotação em {day:%d/%m/%Y}: {prefix} {fmt_number(market)}. Confira o valor."
    )
