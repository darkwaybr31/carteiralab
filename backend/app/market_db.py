"""Catalogue of everything listed on B3 and on the US exchanges.

It lives in its own file, apart from the portfolio: it has thousands of public rows, can be downloaded again at any time and
would only make the backups bigger.
"""

from datetime import date
import threading

from sqlalchemy import Boolean, Date, Float, String, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from app.database import DATA_DIR

MARKET_DB_PATH = DATA_DIR / "mercado.db"
market_engine = create_engine(f"sqlite:///{MARKET_DB_PATH.as_posix()}", connect_args={"check_same_thread": False})
MarketSession = sessionmaker(autoflush=False, bind=market_engine)


class MarketBase(DeclarativeBase):
    pass


class ListedAsset(MarketBase):
    __tablename__ = "listed_assets"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)  # as the price sources write it: WEGE3.SA, BRK-B
    ticker: Mapped[str] = mapped_column(String(20), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    search: Mapped[str] = mapped_column(String(320), nullable=False)  # ticker and names, lower case and without accents
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    exchange: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    hidden: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # rights, warrants, preferred of the US...
    volume: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)  # money traded in the month; B3 only
    isin: Mapped[str | None] = mapped_column(String(12), nullable=True)
    cnpj: Mapped[str | None] = mapped_column(String(14), nullable=True)
    last_seen: Mapped[date] = mapped_column(Date, nullable=False)


class CatalogInfo(MarketBase):
    __tablename__ = "catalog_info"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[str] = mapped_column(String(400), nullable=False)


MarketBase.metadata.create_all(market_engine)

_kinds: dict[str, str] | None = None
_kinds_lock = threading.Lock()


def b3_kind(ticker: str) -> str | None:
    """Type registered by B3 for a ticker; None when the catalogue does not have it."""
    global _kinds
    with _kinds_lock:
        if _kinds is None:
            with MarketSession() as db:
                _kinds = dict(db.query(ListedAsset.ticker, ListedAsset.kind).filter(ListedAsset.exchange == "B3").all())
        return _kinds.get(ticker.strip().upper().removesuffix(".SA"))


def forget_kinds() -> None:
    global _kinds
    with _kinds_lock:
        _kinds = None


# The portfolio classes are fewer than the types: units and ETFs follow the stocks, and BDRs are foreign companies
KIND_CLASS = {
    "acao": "acoes_br", "unit": "acoes_br", "etf": "acoes_br", "bdr": "internacional",
    "fii": "fiis", "fiagro": "fiis", "fundo": "fiis",
}


def b3_asset_class(ticker: str) -> str | None:
    return KIND_CLASS.get(b3_kind(ticker) or "")
