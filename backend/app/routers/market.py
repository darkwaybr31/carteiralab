from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import CatalogStatusOut, ListedAssetOut, MarketMoversSummary, MarketPageOut, MarketRowOut
from app.services import market_screener
from app.services.market_catalog import catalog_status, find_listed, refresh_us_quotes, search_listed, start_sync

NOT_FOUND = "Código não encontrado no catálogo."
router = APIRouter(prefix="/api/market", tags=["Market catalogue"])


@router.get("/search", response_model=list[ListedAssetOut])
def search(q: str = Query(min_length=1, max_length=60), limit: int = Query(default=12, ge=1, le=50)):
    return search_listed(q, limit)


@router.get("/assets/{ticker}", response_model=ListedAssetOut)
def listed_asset(ticker: str):
    found = find_listed(ticker)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return found


@router.get("/status", response_model=CatalogStatusOut)
def get_status():
    return catalog_status()


@router.post("/sync", response_model=CatalogStatusOut, status_code=status.HTTP_202_ACCEPTED)
def sync():
    start_sync()
    return catalog_status()

Limit = Annotated[float | None, Query()]


@router.get("/explore", response_model=MarketPageOut)
def explore(
    q: str = Query(default="", max_length=60),
    market: Literal["b3", "us", ""] = "b3",
    kind: Literal["acao", "fii", "etf", "bdr", "fundo", ""] = "",
    relation: Literal["held", "followed", "outside", ""] = "",
    min_liquidity: Limit = None,
    min_dividend_yield: Limit = None,
    min_roe: Limit = None,
    max_pe: Limit = None,
    max_pb: Limit = None,
    max_debt: Limit = None,
    sort: Literal[market_screener.SORTS] = "liquidity",  # type: ignore[valid-type]
    descending: bool | None = None,
    page: int = Query(default=1, ge=1),
    size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    minimum = {"liquidity": min_liquidity, "dividend_yield_pct": min_dividend_yield, "roe_pct": min_roe}
    maximum = {"pe_ratio": max_pe, "pb_ratio": max_pb, "debt_ebitda": max_debt}
    return market_screener.explore(
        db, q=q, market=market, kind=kind, relation=relation, sort=sort, descending=descending, page=page, size=size,
        minimum={k: v for k, v in minimum.items() if v is not None}, maximum={k: v for k, v in maximum.items() if v is not None},
    )


@router.get("/overview", response_model=MarketMoversSummary)
def overview(db: Session = Depends(get_db)):
    return market_screener.overview(db)


@router.get("/rows/{ticker}", response_model=MarketRowOut)
def market_row(ticker: str, db: Session = Depends(get_db)):
    row = market_screener.market_row(db, ticker)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    if row.exchange != "B3" and refresh_us_quotes([row.symbol]):
        row = market_screener.market_row(db, ticker)
    return row


@router.post("/quotes")
def quotes(symbols: list[str]) -> dict[str, int]:
    """Updates the US prices of what is on the screen."""
    return {"updated": refresh_us_quotes(symbols[:60])}


@router.put("/follow/{ticker}", response_model=MarketRowOut)
def follow(ticker: str, db: Session = Depends(get_db)):
    row = market_screener.follow(db, ticker)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return row


@router.delete("/follow/{symbol}", status_code=status.HTTP_204_NO_CONTENT)
def unfollow(symbol: str, db: Session = Depends(get_db)):
    market_screener.unfollow(db, symbol)
