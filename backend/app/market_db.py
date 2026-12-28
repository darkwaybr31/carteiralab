"""Catalogue of everything listed on B3 and on the US exchanges.

It lives in its own file, apart from the portfolio: it has thousands of public rows, can be downloaded again at any time and
would only make the backups bigger.
"""

from datetime import date, datetime
import threading

from sqlalchemy import Boolean, Date, DateTime, Float, String, create_engine, text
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
    liquidity: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)  # money traded per session, on average; B3 only
    price: Mapped[float | None] = mapped_column(Float, nullable=True)  # last close; not adjusted
    change_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Dividend, bonus or subscription left the price on this session: part of the change went to the holder
    ex_rights: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    price_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    quoted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)  # US only: when the price was asked for, in UTC
    isin: Mapped[str | None] = mapped_column(String(12), nullable=True)
    cnpj: Mapped[str | None] = mapped_column(String(14), nullable=True)
    last_seen: Mapped[date] = mapped_column(Date, nullable=False)


class CatalogInfo(MarketBase):
    __tablename__ = "catalog_info"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[str] = mapped_column(String(400), nullable=False)


SCHEMA = 2


def prepare_market_db() -> None:
    """The content can be downloaded again, so another version of the file is simply replaced."""
    with market_engine.begin() as conn:
        if conn.execute(text("PRAGMA user_version")).scalar() != SCHEMA:
            MarketBase.metadata.drop_all(conn)
            conn.execute(text(f"PRAGMA user_version = {SCHEMA}"))
        MarketBase.metadata.create_all(conn)


prepare_market_db()

_registry: dict[str, tuple[str, str | None, str]] | None = None  # ticker -> (type, CNPJ, name)
_registry_lock = threading.Lock()


def b3_registry() -> dict[str, tuple[str, str | None, str]]:
    """Everything listed on B3: ticker -> (type, CNPJ, name). Do not change it: it is shared."""
    global _registry
    with _registry_lock:
        if _registry is None:
            with MarketSession() as db:
                rows = db.query(ListedAsset.ticker, ListedAsset.kind, ListedAsset.cnpj, ListedAsset.name)
                _registry = {t: (kind, cnpj, name) for t, kind, cnpj, name in rows.filter(ListedAsset.exchange == "B3")}
        return _registry


def forget_registry() -> None:
    global _registry
    with _registry_lock:
        _registry = None


def b3_kind(ticker: str) -> str | None:
    """Type registered by B3 for a ticker; None when the catalogue does not have it."""
    return b3_registry().get(ticker.strip().upper().removesuffix(".SA"), (None,))[0]


# The portfolio classes are fewer than the types: units and ETFs follow the stocks, and BDRs are foreign companies
KIND_CLASS = {
    "acao": "acoes_br", "unit": "acoes_br", "etf": "acoes_br", "bdr": "internacional",
    "fii": "fiis", "fiagro": "fiis", "fundo": "fiis",
}


def b3_asset_class(ticker: str) -> str | None:
    return KIND_CLASS.get(b3_kind(ticker) or "")
