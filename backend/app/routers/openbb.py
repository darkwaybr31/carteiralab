from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import TerminalWatchlistItem
from app.schemas import (
    CompareResponse,
    EarningsAnalysisOut,
    FinancialStatementsOut,
    MacroTapeResponse,
    MarketMoversOut,
    OpenBBFundamentalsOut,
    OpenBBHistoryOut,
    OpenBBNewsOut,
    OpenBBQuoteOut,
    OpenBBStatusOut,
    OptionsMonitorOut,
    OwnershipAnalysisOut,
    PeerComparisonOut,
    SecurityDescriptionOut,
    TerminalDetailsOut,
    TerminalSnapshotOut,
    TerminalWatchlistItemCreate,
    TerminalWatchlistItemOut,
    YieldCurveMacroOut,
)
from app.services.openbb_bridge import (
    DEFAULT_OPENBB_PROVIDER,
    align_fundamentals,
    fetch_compare_series,
    fetch_macro_tape,
    fetch_openbb_fundamentals,
    fetch_openbb_history,
    fetch_openbb_news,
    fetch_openbb_quote,
    fetch_terminal_details,
    fetch_terminal_snapshot,
    get_openbb_status,
    with_stored_price,
)
from app.services.openbb_terminal_extras import (
    fetch_earnings_analysis,
    fetch_financial_statements,
    fetch_market_movers,
    fetch_options_monitor,
    fetch_ownership_analysis,
    fetch_peer_comparison,
    fetch_security_description,
    fetch_yield_curve_and_macro,
)
from app.services.fundamentals import Fundamentals

router = APIRouter(prefix="/api/openbb", tags=["OpenBB v5 Bridge"])


@router.get("/status", response_model=OpenBBStatusOut)
def openbb_status(api_url: str | None = Query(default=None)):
    return get_openbb_status(api_url=api_url, force=True)


@router.get("/quote", response_model=OpenBBQuoteOut)
def openbb_quote(
    symbol: str = Query(..., min_length=1, max_length=24),
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
):
    return fetch_openbb_quote(symbol=symbol, provider=provider, api_url=api_url)


@router.get("/fundamentals", response_model=OpenBBFundamentalsOut)
def openbb_fundamentals(
    symbol: str = Query(..., min_length=1, max_length=24),
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    fundamentals = fetch_openbb_fundamentals(symbol=symbol, provider=provider, api_url=api_url)
    quote = fetch_openbb_quote(symbol=symbol, provider=provider, api_url=api_url)
    book = Fundamentals(db)
    price = with_stored_price(book, quote).price
    return align_fundamentals(book, fundamentals, fundamentals.symbol, price)[0]


@router.get("/history", response_model=OpenBBHistoryOut)
def openbb_history(
    symbol: str = Query(..., min_length=1, max_length=24),
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    days: int = Query(default=90, ge=7, le=1825),
    interval: Literal["1d", "1wk"] = Query(default="1d"),
    api_url: str | None = Query(default=None),
):
    return fetch_openbb_history(
        symbol=symbol, provider=provider, days=days, interval=interval, api_url=api_url
    )


@router.get("/news", response_model=OpenBBNewsOut)
def openbb_news(
    symbol: str = Query(..., min_length=1, max_length=24),
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    limit: int = Query(default=5, ge=1, le=20),
    api_url: str | None = Query(default=None),
):
    return fetch_openbb_news(symbol=symbol, provider=provider, limit=limit, api_url=api_url)


@router.get("/terminal/{symbol}", response_model=TerminalSnapshotOut)
def openbb_terminal_snapshot(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    days: int = Query(default=365, ge=30, le=1825),
    interval: Literal["1d", "1wk"] = Query(default="1d"),
    include_portfolio: bool = Query(default=True),
    only_chart: bool = Query(default=False, description="Leave indicators and news to /terminal/{symbol}/details"),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_terminal_snapshot(
        db=db,
        symbol=symbol,
        provider=provider,
        days=days,
        interval=interval,
        include_portfolio=include_portfolio,
        api_url=api_url,
        only_chart=only_chart,
    )


@router.get("/terminal/{symbol}/details", response_model=TerminalDetailsOut)
def openbb_terminal_details(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    include_portfolio: bool = Query(default=True),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_terminal_details(db, symbol, provider, include_portfolio, api_url)


@router.get("/compare", response_model=CompareResponse)
def openbb_compare(
    symbols: str = Query(..., description="Comma-separated symbols, e.g. WEGE3.SA,^BVSP"),
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    days: int = Query(default=365, ge=30, le=1825),
    api_url: str | None = Query(default=None),
):
    sym_list = [s.strip() for s in symbols.split(",") if s.strip()]
    return fetch_compare_series(symbols=sym_list, provider=provider, days=days, api_url=api_url)


@router.get("/macro", response_model=MacroTapeResponse)
def openbb_macro_tape(
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_macro_tape(db=db, api_url=api_url)


@router.get("/financials/{symbol}", response_model=FinancialStatementsOut)
def openbb_financials(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_financial_statements(symbol=symbol, provider=provider, api_url=api_url, db=db)


@router.get("/description/{symbol}", response_model=SecurityDescriptionOut)
def openbb_description(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
):
    return fetch_security_description(symbol=symbol, provider=provider, api_url=api_url)


@router.get("/peers/{symbol}", response_model=PeerComparisonOut)
def openbb_peers(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_peer_comparison(symbol=symbol, provider=provider, api_url=api_url, db=db)


@router.get("/yield-curve", response_model=YieldCurveMacroOut)
def openbb_yield_curve(
    provider: str = Query(default="federal_reserve"),
    wait: bool = Query(default=True, description="false: answer at once with the last values"),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_yield_curve_and_macro(db=db, provider=provider, api_url=api_url, wait=wait)


@router.get("/movers", response_model=MarketMoversOut)
def openbb_movers(
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
):
    return fetch_market_movers(provider=provider, api_url=api_url)


@router.get("/earnings/{symbol}", response_model=EarningsAnalysisOut)
def openbb_earnings(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    return fetch_earnings_analysis(symbol=symbol, provider=provider, api_url=api_url, db=db)


@router.get("/ownership/{symbol}", response_model=OwnershipAnalysisOut)
def openbb_ownership(
    symbol: str,
    provider: str = Query(default=DEFAULT_OPENBB_PROVIDER),
    api_url: str | None = Query(default=None),
):
    return fetch_ownership_analysis(symbol=symbol, provider=provider, api_url=api_url)


@router.get("/options/{symbol}", response_model=OptionsMonitorOut)
def openbb_options(
    symbol: str,
    expiration: str | None = Query(default=None),
    provider: str = Query(default="cboe"),
    api_url: str | None = Query(default=None),
):
    return fetch_options_monitor(
        symbol=symbol,
        expiration=expiration,
        provider=provider,
        api_url=api_url,
    )


@router.get("/watchlist", response_model=list[TerminalWatchlistItemOut])
def list_terminal_watchlist(
    group_name: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(TerminalWatchlistItem)
    if group_name:
        q = q.filter(TerminalWatchlistItem.group_name == group_name)
    return q.order_by(TerminalWatchlistItem.group_name.asc(), TerminalWatchlistItem.symbol.asc()).all()


@router.post("/watchlist", response_model=TerminalWatchlistItemOut, status_code=status.HTTP_201_CREATED)
def add_terminal_watchlist_item(
    payload: TerminalWatchlistItemCreate,
    db: Session = Depends(get_db),
):
    sym = payload.symbol.strip().upper()
    grp = payload.group_name.strip() or "Principal"
    lbl = (payload.label or sym.replace(".SA", "").replace("-USD", "")).strip()
    existing = (
        db.query(TerminalWatchlistItem)
        .filter(
            TerminalWatchlistItem.group_name == grp,
            TerminalWatchlistItem.symbol == sym,
        )
        .first()
    )
    if existing is not None:
        existing.label = lbl
        if payload.notes is not None:
            existing.notes = payload.notes
        db.commit()
        db.refresh(existing)
        return existing

    item = TerminalWatchlistItem(
        group_name=grp,
        symbol=sym,
        label=lbl,
        notes=payload.notes,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/watchlist/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_terminal_watchlist_item(item_id: int, db: Session = Depends(get_db)):
    item = db.get(TerminalWatchlistItem, item_id)
    if item is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item de watchlist não encontrado.")
    db.delete(item)
    db.commit()
