from fastapi import APIRouter, HTTPException, Query, status

from app.schemas import CatalogStatusOut, ListedAssetOut
from app.services.market_catalog import catalog_status, find_listed, search_listed, start_sync

router = APIRouter(prefix="/api/market", tags=["Market catalogue"])


@router.get("/search", response_model=list[ListedAssetOut])
def search(q: str = Query(min_length=1, max_length=60), limit: int = Query(default=12, ge=1, le=50)):
    return search_listed(q, limit)


@router.get("/assets/{ticker}", response_model=ListedAssetOut)
def listed_asset(ticker: str):
    found = find_listed(ticker)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Código não encontrado no catálogo.")
    return found


@router.get("/status", response_model=CatalogStatusOut)
def get_status():
    return catalog_status()


@router.post("/sync", response_model=CatalogStatusOut, status_code=status.HTTP_202_ACCEPTED)
def sync():
    start_sync()
    return catalog_status()
