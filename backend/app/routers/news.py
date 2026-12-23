from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import NewsHubResponse, NewsRefreshResponse
from app.services.news import list_news_hub, refresh_market_news, toggle_bookmark

router = APIRouter(prefix="/api/news", tags=["Market News Hub"])


@router.get("", response_model=NewsHubResponse)
def get_news(
    category: str | None = Query(default=None),
    ticker: str | None = Query(default=None),
    only_portfolio: bool = Query(default=False),
    only_bookmarked: bool = Query(default=False),
    search: str | None = Query(default=None),
    limit: int = Query(default=60, ge=1, le=150),
    db: Session = Depends(get_db),
):
    return list_news_hub(
        db=db,
        category=category,
        ticker=ticker,
        only_portfolio=only_portfolio,
        only_bookmarked=only_bookmarked,
        search=search,
        limit=limit,
    )


@router.post("/refresh", response_model=NewsRefreshResponse)
def post_refresh_news(db: Session = Depends(get_db)):
    return refresh_market_news(db)


@router.patch("/{article_id}/bookmark")
def patch_bookmark(article_id: int, db: Session = Depends(get_db)):
    row = toggle_bookmark(db, article_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notícia não encontrada.")
    return {"id": row.id, "is_bookmarked": row.is_bookmarked}
