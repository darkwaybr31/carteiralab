"""Where each asset is held. The broker of a transaction changes nothing in average price, taxes or returns."""

from collections import defaultdict
from collections.abc import Iterable
from datetime import date
import re
import unicodedata

from sqlalchemy.orm import Session, selectinload

from app.models import Asset, Transaction
from app.schemas import BrokerFillRequest, BrokerOut, BrokerPositionOut, BrokerReportOut, MissingBrokerOut
from app.services.balance import apply_to_quantity, replay_key
from app.services.fixed_income import calculate_fixed_income_position, count_business_days
from app.services.market_data import get_indicators_dict
from app.services.portfolio import build_portfolio_summary
from app.services.rate_history import load_rate_history

MAX_NAME = 60
SETTLEMENT_DAYS = 2
# Words that say what the company is, not which one: "XP INVESTIMENTOS CCTVM S/A" is "XP"
_GENERIC = frozenset(
    "A S SA LTDA CIA E DE DO DA DOS DAS BANCO BCO CORRETORA CORRETORAS DISTRIBUIDORA CCTVM CTVM DTVM CCVM CVM CV TVM CAMBIO TITULOS "
    "VALORES MOBILIARIOS MOB INVESTIMENTO INVESTIMENTOS INVEST".split()
)


def _words(name: str) -> list[str]:
    text = unicodedata.normalize("NFD", name.upper()).encode("ascii", "ignore").decode()
    words = re.findall(r"[A-Z0-9]+", text)
    return [w for w in words if w not in _GENERIC] or words


def same_broker(a: str, b: str) -> bool:
    """Loose match between a name typed by the user and the full name B3 prints."""
    first, second = _words(a), _words(b)
    if not first or not second or first[0] != second[0]:
        return False
    return set(first) <= set(second) or set(second) <= set(first)


def broker_names(db: Session) -> list[str]:
    rows = db.query(Transaction.broker).filter(Transaction.broker.is_not(None)).distinct().all()
    return sorted((name for name, in rows), key=str.casefold)


def known_broker(name: str | None, names: Iterable[str], loose: bool = False) -> str | None:
    """The spelling already in use, so that one broker does not become two."""
    if not name:
        return None
    for known in names:
        if known.casefold() == name.casefold() or (loose and same_broker(known, name)):
            return known
    return name[:MAX_NAME].strip()


def quantity_by_broker(transactions: Iterable[Transaction], until: date, settled_only: bool = False) -> dict[str | None, float]:
    """Shares at each broker; None gathers what has no broker. A negative balance means a sale recorded at the wrong place."""
    held: dict[str | None, float] = defaultdict(float)
    for tx in sorted(transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        if tx.trade_date > until:
            break
        if settled_only and tx.tx_type in ("buy", "sell") and count_business_days(tx.trade_date, until) < SETTLEMENT_DAYS:
            continue
        if tx.tx_type == "split":
            for broker in held:
                held[broker] = held[broker] * tx.quantity
        elif tx.tx_type == "bonus" and tx.broker is None and any(q > 0 for q in held.values()):
            # The company credits every shareholder account in proportion
            total = sum(q for q in held.values() if q > 0)
            for broker, quantity in list(held.items()):
                if quantity > 0:
                    held[broker] += tx.quantity * quantity / total
        elif tx.tx_type == "sell":
            held[tx.broker] -= tx.quantity
        else:
            held[tx.broker] = apply_to_quantity(held[tx.broker], tx.tx_type, tx.quantity)
    return {broker: quantity for broker, quantity in held.items() if abs(quantity) > 1e-6}


def build_broker_report(db: Session) -> BrokerReportOut:
    today = date.today()
    holdings = {h.asset_id: h for h in build_portfolio_summary(db).holdings}
    values, _, _ = get_indicators_dict(db)
    cdi, ipca = values["CDI_ANNUAL"], values["IPCA_ANNUAL"]
    rates = load_rate_history(db, cdi, ipca)

    positions: dict[str | None, list[BrokerPositionOut]] = defaultdict(list)
    missing: list[MissingBrokerOut] = []
    for asset in db.query(Asset).options(selectinload(Asset.transactions)).order_by(Asset.ticker).all():
        holding = holdings.get(asset.id)
        unknown = sum(t.broker is None and t.tx_type != "split" for t in asset.transactions)
        if unknown:
            missing.append(MissingBrokerOut(asset_id=asset.id, ticker=asset.ticker, name=asset.name, transactions=unknown))
        if asset.asset_class == "renda_fixa":
            # Redemptions follow the curve of the purchases made at the same broker
            for broker in {t.broker for t in asset.transactions}:
                own = [t for t in asset.transactions if t.broker == broker]
                quantity, _, value = calculate_fixed_income_position(asset, own, cdi, ipca, rates=rates)
                if value > 0.01:
                    positions[broker].append(_position(asset, quantity, value))
            continue
        unit_value = holding.current_value_brl / holding.quantity if holding and holding.quantity > 1e-9 else 0.0
        for broker, quantity in quantity_by_broker(asset.transactions, today).items():
            positions[broker].append(_position(asset, quantity, quantity * unit_value))

    total = sum(p.value_brl for items in positions.values() for p in items)
    brokers = [
        BrokerOut(
            broker=broker,
            value_brl=round(sum(p.value_brl for p in items), 2),
            weight_pct=round(sum(p.value_brl for p in items) / total * 100.0, 2) if total > 0 else 0.0,
            positions=sorted(items, key=lambda p: -p.value_brl),
        )
        for broker, items in positions.items()
    ]
    # Known brokers first, by size; what is missing goes last
    brokers.sort(key=lambda b: (b.broker is None, -b.value_brl))
    return BrokerReportOut(brokers=brokers, names=broker_names(db), missing=missing)


def _position(asset: Asset, quantity: float, value: float) -> BrokerPositionOut:
    return BrokerPositionOut(
        asset_id=asset.id, ticker=asset.ticker, asset_class=asset.asset_class,  # type: ignore[arg-type]
        quantity=round(quantity, 8), value_brl=round(value, 2),
    )


def fill_missing_brokers(db: Session, payload: BrokerFillRequest) -> int:
    """Set the broker of the transactions that have none, in the chosen assets."""
    broker = known_broker(payload.broker, broker_names(db))
    count = (
        db.query(Transaction)
        .filter(Transaction.asset_id.in_(payload.asset_ids), Transaction.broker.is_(None), Transaction.tx_type != "split")
        .update({Transaction.broker: broker}, synchronize_session=False)
    )
    db.commit()
    return count


def rename_broker(db: Session, old: str, new: str) -> int:
    """Rename a broker; with the name of another one, both become one."""
    others = [n for n in broker_names(db) if n != old]
    count = (
        db.query(Transaction)
        .filter(Transaction.broker == old)
        .update({Transaction.broker: known_broker(new, others)}, synchronize_session=False)
    )
    db.commit()
    return count
