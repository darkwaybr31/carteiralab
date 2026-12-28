"""The whole market in one table: price, liquidity and indicators, and how each asset relates to the portfolio."""

import threading

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.market_db import CatalogInfo, ListedAsset, MarketSession
from app.models import Asset, CvmFiiCache, CvmQuarterCache, CvmStatementCache, SplitEvent, TerminalWatchlistItem
from app.schemas import MarketMoversSummary, MarketPageOut, MarketRowOut
from app.services.fundamentals import CATALOG_SOURCE, Fundamentals
from app.services.market_catalog import plain, to_out
from app.services.market_data import infer_yahoo_symbol
from app.services.portfolio import build_portfolio_summary

INDICATORS = ("pe_ratio", "pb_ratio", "ev_ebitda", "dividend_yield_pct", "roe_pct", "net_margin_pct", "debt_ebitda")
KIND_GROUPS = {"acao": ("acao", "unit"), "fii": ("fii", "fiagro"), "etf": ("etf",), "bdr": ("bdr",), "fundo": ("fundo",)}
SORTS = ("liquidity", "change_pct", "price", "ticker", *INDICATORS)
LOWEST_FIRST = ("pe_ratio", "pb_ratio", "ev_ebitda", "debt_ebitda", "ticker")
MOVERS_LIQUIDITY = 1_000_000.0  # below this, one small trade moves the price

_table: tuple[tuple, list[MarketRowOut]] | None = None
_table_lock = threading.Lock()


def _version(db: Session) -> tuple:
    stamps = [db.query(func.count(), func.max(t.updated_at)).select_from(t).one() for t in (CvmStatementCache, CvmQuarterCache, CvmFiiCache)]
    with MarketSession() as market:
        info = market.query(CatalogInfo.key, CatalogInfo.value).order_by(CatalogInfo.key).all()
        quoted = market.query(func.max(ListedAsset.quoted_at), func.count(ListedAsset.price), func.max(ListedAsset.price_date)).one()
    return (*map(tuple, stamps), db.query(func.count(SplitEvent.id)).scalar(), tuple(map(tuple, info)), tuple(quoted))


def _indicators(book: Fundamentals, row: ListedAsset) -> dict:
    """Only from reports filed at CVM; nothing is estimated for who does not have one."""
    if row.exchange != "B3" or not row.price:
        return {}
    if row.kind in ("acao", "unit") and (row.ticker in book.statements or row.ticker in book.quarters):
        source = {"ticker": row.ticker, "asset_class": "acoes_br"}
    elif row.ticker in book.fiis:
        source = {"ticker": row.ticker, "asset_class": "fiis"}
    else:
        return {}
    figures = book.effective(source, row.price)
    if figures["fundamentals_source"] == CATALOG_SOURCE:
        return {}
    return {name: figures.get(name) for name in (*INDICATORS, "fundamentals_source")}


def market_table(db: Session) -> list[MarketRowOut]:
    """Built again only when prices or reports change. The rows are shared: copy before changing."""
    global _table
    version = (id(db.get_bind()), *_version(db))
    with _table_lock:
        if _table is None or _table[0] != version:
            book = Fundamentals(db)
            with MarketSession() as market:
                listed = market.query(ListedAsset).filter(ListedAsset.hidden.is_(False)).all()
                rows = [
                    MarketRowOut(
                        **to_out(r).model_dump(), price=r.price, change_pct=r.change_pct, price_date=r.price_date, ex_rights=r.ex_rights,
                        liquidity=r.liquidity or None, search=r.search, **_indicators(book, r),
                    )
                    for r in listed
                ]
            _table = (version, rows)
        return _table[1]


def relations(db: Session) -> tuple[dict[str, float], set[str]]:
    """(symbol -> weight in the portfolio, symbols followed). By symbol: BTC is a crypto here and an ETF in the US."""
    weights = {h.asset_id: h.current_weight_pct for h in build_portfolio_summary(db).holdings if h.quantity > 0}
    held = {
        (a.yahoo_symbol or infer_yahoo_symbol(a.ticker, a.asset_class, a.currency) or a.ticker).upper(): weights[a.id]
        for a in db.query(Asset).all() if a.id in weights
    }
    return held, {symbol.upper() for symbol, in db.query(TerminalWatchlistItem.symbol)}


def _with_relation(row: MarketRowOut, held: dict[str, float], followed: set[str]) -> MarketRowOut:
    return row.model_copy(update={"weight_pct": held.get(row.symbol), "followed": row.symbol in followed})


def explore(
    db: Session,
    q: str = "",
    market: str = "b3",
    kind: str = "",
    relation: str = "",
    minimum: dict[str, float] | None = None,
    maximum: dict[str, float] | None = None,
    sort: str = "liquidity",
    descending: bool | None = None,
    page: int = 1,
    size: int = 25,
) -> MarketPageOut:
    held, followed = relations(db)
    words = plain(q).split()
    kinds = KIND_GROUPS.get(kind)

    def wanted(r: MarketRowOut) -> bool:
        if market and (r.exchange == "B3") != (market == "b3"):
            return False
        if kinds and r.kind not in kinds:
            return False
        if relation:
            is_held, is_followed = r.symbol in held, r.symbol in followed
            if not {"held": is_held, "followed": is_followed, "outside": not is_held}[relation]:
                return False
        if not all(w in r.search for w in words):
            return False
        for name, limit in (minimum or {}).items():
            value = getattr(r, name)
            if value is None or value < limit:
                return False
        for name, limit in (maximum or {}).items():
            value = getattr(r, name)
            # A negative multiple is a loss or a negative equity, and not a bargain
            if value is None or value > limit or (name in ("pe_ratio", "pb_ratio", "ev_ebitda") and value <= 0):
                return False
        return True

    found = [r for r in market_table(db) if wanted(r)]
    if descending is None:
        descending = sort not in LOWEST_FIRST

    def known(r: MarketRowOut) -> bool:
        value = getattr(r, sort)
        return value is not None and not (sort in ("pe_ratio", "pb_ratio", "ev_ebitda") and value <= 0)

    # Without the figure, the asset goes to the end in both directions
    first = sorted((r for r in found if known(r)), key=lambda r: r.ticker)
    first.sort(key=lambda r: getattr(r, sort), reverse=descending)
    ordered = first + sorted((r for r in found if not known(r)), key=lambda r: (-(r.liquidity or 0.0), r.ticker))
    start = (page - 1) * size
    return MarketPageOut(
        rows=[_with_relation(r, held, followed) for r in ordered[start:start + size]],
        total=len(ordered), page=page, size=size,
        with_indicators=sum(r.fundamentals_source is not None for r in ordered),
    )


def overview(db: Session, size: int = 6) -> MarketMoversSummary:
    held, followed = relations(db)
    table = market_table(db)
    b3 = [r for r in table if r.exchange == "B3"]
    last = max((r.price_date for r in b3 if r.price_date), default=None)
    moved = [
        r for r in b3
        if r.kind in ("acao", "unit") and r.change_pct is not None and not r.ex_rights and r.price_date == last and (r.liquidity or 0) >= MOVERS_LIQUIDITY
    ]

    def out(rows: list[MarketRowOut]) -> list[MarketRowOut]:
        return [_with_relation(r, held, followed) for r in rows]

    by_change = sorted(moved, key=lambda r: r.change_pct or 0.0)
    return MarketMoversSummary(
        price_date=last,
        gainers=out([r for r in by_change[::-1][:size] if (r.change_pct or 0) > 0]),
        losers=out([r for r in by_change[:size] if (r.change_pct or 0) < 0]),
        most_traded=out(sorted(moved, key=lambda r: -(r.liquidity or 0.0))[:size]),
        up=sum((r.change_pct or 0) > 0 for r in moved),
        down=sum((r.change_pct or 0) < 0 for r in moved),
        held=out(sorted((r for r in table if r.symbol in held), key=lambda r: -held[r.symbol])),
        followed=out(sorted((r for r in table if r.symbol in followed), key=lambda r: r.ticker)),
    )


def market_row(db: Session, ticker: str) -> MarketRowOut | None:
    code = ticker.strip().upper()
    row = next((r for r in market_table(db) if code in (r.ticker, r.symbol)), None)
    return _with_relation(row, *relations(db)) if row else None


def follow(db: Session, ticker: str) -> MarketRowOut | None:
    row = market_row(db, ticker)
    if row is None:
        return None
    if not row.followed:
        db.add(TerminalWatchlistItem(group_name="Principal", symbol=row.symbol, label=row.name[:64]))
        db.commit()
    return row.model_copy(update={"followed": True})


def unfollow(db: Session, symbol: str) -> None:
    db.query(TerminalWatchlistItem).filter(TerminalWatchlistItem.symbol == symbol.strip().upper()).delete()
    db.commit()
