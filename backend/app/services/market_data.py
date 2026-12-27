from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import NamedTuple

import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import Asset, HistoricalPrice, MarketIndicator, SplitEvent, Transaction

DEFAULT_INDICATORS = {
    "USD_BRL": 5.65,
    "CDI_ANNUAL": 12.15,
    "IPCA_ANNUAL": 4.65,
}

# Catalog prices match early January 2025 (BTC 94,500; VOO 542.50); its per-share figures are of that date
CATALOG_DATE = date(2025, 1, 1)
PARALLEL_DOWNLOADS = 6  # more than this and Yahoo starts refusing requests
BCB_WINDOW_DAYS = 3650  # just under the 10-year limit

BENCHMARK_YAHOO_SYMBOLS = ["^BVSP", "^GSPC", "USDBRL=X"]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CarteiraLab/1.0",
    "Accept": "application/json",
}


def ensure_default_indicators(db: Session) -> dict[str, MarketIndicator]:
    now = datetime.now(timezone.utc)
    result: dict[str, MarketIndicator] = {}
    for key, val in DEFAULT_INDICATORS.items():
        row = db.get(MarketIndicator, key)
        if row is None:
            row = MarketIndicator(key=key, value=val, source="fallback", updated_at=now)
            db.add(row)
        result[key] = row
    db.commit()
    return result


def get_indicators_dict(db: Session) -> tuple[dict[str, float], dict[str, str], datetime | None]:
    rows = ensure_default_indicators(db)
    values = {k: float(v.value) for k, v in rows.items()}
    sources = {k: v.source for k, v in rows.items()}
    latest = max((v.updated_at for v in rows.values() if v.updated_at is not None), default=None)
    return values, sources, latest


def list_stale_indicators(db: Session, since: datetime) -> list[str]:
    """Labels of the indicators no source has updated since ``since``."""
    labels = {"USD_BRL": "Dólar", "CDI_ANNUAL": "CDI", "IPCA_ANNUAL": "IPCA"}
    out = []
    for key, row in ensure_default_indicators(db).items():
        updated = row.updated_at.replace(tzinfo=timezone.utc) if row.updated_at.tzinfo is None else row.updated_at
        if row.source == "fallback" or updated < since:
            out.append(labels.get(key, key))
    return out


def infer_yahoo_symbol(ticker: str, asset_class: str, currency: str | None = None) -> str | None:
    clean = ticker.strip().upper()
    if asset_class == "renda_fixa":
        return None
    # A foreign asset priced in BRL is listed on B3 (BDR or local ETF)
    if asset_class in ("acoes_br", "fiis") or (asset_class == "internacional" and currency == "BRL"):
        return clean if clean.endswith(".SA") else f"{clean}.SA"
    if asset_class == "cripto":
        return clean if "-" in clean else f"{clean}-USD"
    return clean


def _fetch_yahoo_price(client: httpx.Client, symbol: str) -> float | None:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    try:
        resp = client.get(url, params={"interval": "1d", "range": "5d"}, timeout=8.0)
        if resp.status_code != 200:
            return None
        payload = resp.json()
        results = payload.get("chart", {}).get("result")
        if not results:
            return None
        meta = results[0].get("meta", {})
        price = meta.get("regularMarketPrice") or meta.get("chartPreviousClose")
        if price is not None and float(price) > 0:
            return float(price)
    except Exception:
        return None
    return None


def _fetch_bcb_series_last(client: httpx.Client, series_code: int, n: int = 1) -> list[float]:
    url = f"https://api.bcb.gov.br/dados/serie/bcdata.sgs.{series_code}/dados/ultimos/{n}"
    try:
        resp = client.get(url, params={"formato": "json"}, timeout=8.0)
        if resp.status_code != 200:
            return []
        data = resp.json()
        return [float(item["valor"].replace(",", ".")) for item in data if "valor" in item]
    except Exception:
        return []


def _fetch_bcb_series_dated(client: httpx.Client, series_code: int, start: date) -> list[tuple[date, float]]:
    """Points since ``start``. The API refuses windows over 10 years, so longer ranges are read in blocks."""
    url = f"https://api.bcb.gov.br/dados/serie/bcdata.sgs.{series_code}/dados"
    out: dict[date, float] = {}
    today = date.today()
    while start <= today:
        end = min(today, start + timedelta(days=BCB_WINDOW_DAYS))
        params = {"formato": "json", "dataInicial": f"{start:%d/%m/%Y}", "dataFinal": f"{end:%d/%m/%Y}"}
        try:
            resp = client.get(url, params=params, timeout=20.0)
            if resp.status_code == 200:
                for item in resp.json():
                    day = datetime.strptime(item["data"], "%d/%m/%Y").date()
                    out[day] = float(item["valor"].replace(",", "."))
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            pass  # keep the blocks already read; the cache fills the rest
        start = end + timedelta(days=1)
    return sorted(out.items())


class YahooHistory(NamedTuple):
    closes: list[tuple[date, float]]  # already adjusted for the splits below
    splits: list[tuple[date, float]]


def _parse_yahoo_splits(result: dict) -> list[tuple[date, float]]:
    out: list[tuple[date, float]] = []
    for item in ((result.get("events") or {}).get("splits") or {}).values():
        numerator, denominator = float(item.get("numerator") or 0), float(item.get("denominator") or 0)
        if numerator > 0 and denominator > 0 and numerator != denominator:
            day = datetime.fromtimestamp(item["date"], tz=timezone.utc).date()
            out.append((day, round(numerator / denominator, 8)))
    return sorted(out)


def _fetch_yahoo_history(client: httpx.Client, symbol: str, start: date) -> YahooHistory:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    try:
        params = {
            "interval": "1d",
            "events": "split",
            "period1": int(datetime(start.year, start.month, start.day, tzinfo=timezone.utc).timestamp()),
            "period2": int(datetime.now(timezone.utc).timestamp()),
        }
        resp = client.get(url, params=params, timeout=15.0)
        if resp.status_code != 200:
            return YahooHistory([], [])
        results = resp.json().get("chart", {}).get("result")
        if not results:
            return YahooHistory([], [])
        timestamps = results[0].get("timestamp") or []
        closes = results[0].get("indicators", {}).get("quote", [{}])[0].get("close") or []
        by_date: dict[date, float] = {}
        for ts, close in zip(timestamps, closes):
            if close is None or float(close) <= 0:
                continue
            d = datetime.fromtimestamp(ts, tz=timezone.utc).date()
            by_date[d] = float(close)
        return YahooHistory(sorted(by_date.items()), _parse_yahoo_splits(results[0]))
    except Exception:
        return YahooHistory([], [])


def _upsert_history_points(
    db: Session,
    symbol: str,
    points: list[tuple[date, float]],
    source: str,
) -> int:
    if not points:
        return 0
    existing = {
        row.price_date: row
        for row in db.query(HistoricalPrice).filter(HistoricalPrice.symbol == symbol).all()
    }
    saved = 0
    for d, val in points:
        if d in existing:
            if abs(existing[d].close_price - val) > 1e-8:
                existing[d].close_price = val
                existing[d].source = source
                saved += 1
        else:
            db.add(HistoricalPrice(symbol=symbol, price_date=d, close_price=val, source=source))
            saved += 1
    return saved


def _history_start(db: Session, today: date) -> date:
    """At least two years, and always a few days before the first transaction."""
    first = db.query(func.min(Transaction.trade_date)).scalar()
    two_years_ago = today - timedelta(days=731)
    return min(two_years_ago, first - timedelta(days=7)) if first else two_years_ago


def upsert_split_events(db: Session, symbol: str, events: list[tuple[date, float]]) -> None:
    known = {e.event_date: e for e in db.query(SplitEvent).filter(SplitEvent.symbol == symbol).all()}
    for day, factor in events:
        if day in known:
            known[day].factor = factor
        else:
            db.add(SplitEvent(symbol=symbol, event_date=day, factor=factor))


def catalog_symbols() -> list[str]:
    from app.services.screener import SCREENER_UNIVERSE  # imported here because the screener depends on this module

    symbols = (infer_yahoo_symbol(row["ticker"], row["asset_class"], row["currency"]) for row in SCREENER_UNIVERSE)
    return [s for s in symbols if s]


def refresh_market_data(db: Session, include_history: bool = True) -> tuple[int, list[str], int]:
    """
    Refresh macro indicators (USD/BRL, CDI, IPCA) from BCB/Yahoo,
    live prices for all market-traded assets, and optional historical series since the first transaction.
    Gracefully preserves cached values if offline or rate-limited.
    """
    indicators = ensure_default_indicators(db)
    now = datetime.now(timezone.utc)
    updated_assets = 0
    failed_assets: list[str] = []
    history_saved = 0
    today = date.today()
    history_start = _history_start(db, today)
    ipca_start = date(today.year - 1, today.month, 1) - timedelta(days=62)  # 12 published months, despite the lag

    with httpx.Client(headers=HEADERS, follow_redirects=True) as client:
        # 1. USD/BRL via Yahoo first, fallback BCB PTAX (serie 1)
        usd_brl = _fetch_yahoo_price(client, "USDBRL=X")
        if usd_brl is not None:
            indicators["USD_BRL"].value = round(usd_brl, 4)
            indicators["USD_BRL"].source = "yahoo"
            indicators["USD_BRL"].updated_at = now
        else:
            ptax = _fetch_bcb_series_last(client, 1, 1)
            if ptax:
                indicators["USD_BRL"].value = round(ptax[-1], 4)
                indicators["USD_BRL"].source = "bcb"
                indicators["USD_BRL"].updated_at = now

        # 2. CDI daily (serie 12) -> annualized (252 business days)
        cdi_dated = _fetch_bcb_series_dated(client, 12, history_start if include_history else today - timedelta(days=15))
        if cdi_dated:
            cdi_daily_pct = cdi_dated[-1][1] / 100.0
            cdi_annual = ((1.0 + cdi_daily_pct) ** 252 - 1.0) * 100.0
            indicators["CDI_ANNUAL"].value = round(cdi_annual, 2)
            indicators["CDI_ANNUAL"].source = "bcb"
            indicators["CDI_ANNUAL"].updated_at = now
            if include_history:
                history_saved += _upsert_history_points(db, "BCB:CDI", cdi_dated, "bcb")

        # 3. IPCA monthly (serie 433) -> trailing 12 months accumulated
        ipca_dated = _fetch_bcb_series_dated(client, 433, min(history_start, ipca_start) if include_history else ipca_start)
        if len(ipca_dated) >= 12:
            acc = 1.0
            for _, m in ipca_dated[-12:]:
                acc *= 1.0 + m / 100.0
            indicators["IPCA_ANNUAL"].value = round((acc - 1.0) * 100.0, 2)
            indicators["IPCA_ANNUAL"].source = "bcb"
            indicators["IPCA_ANNUAL"].updated_at = now
            if include_history:
                history_saved += _upsert_history_points(db, "BCB:IPCA", ipca_dated, "bcb")

        # Monthly Selic (serie 4390): interest of overdue DARFs
        if include_history:
            selic = _fetch_bcb_series_dated(client, 4390, history_start.replace(day=1))
            history_saved += _upsert_history_points(db, "BCB:SELIC", selic, "bcb")

        # 4. Benchmarks and assets: download in parallel, then write from this thread (the session is not thread-safe)
        symbols: dict[int, str] = {}
        assets = [a for a in db.query(Asset).all() if a.asset_class != "renda_fixa"]
        for asset in assets:
            symbol = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency)
            if symbol:
                symbols[asset.id] = symbol

        def download(symbol: str) -> tuple[YahooHistory, float | None]:
            history = _fetch_yahoo_history(client, symbol, history_start) if include_history else YahooHistory([], [])
            if history.closes:
                return history, history.closes[-1][1]
            return history, None if symbol in BENCHMARK_YAHOO_SYMBOLS else _fetch_yahoo_price(client, symbol)

        wanted = list(dict.fromkeys([*(BENCHMARK_YAHOO_SYMBOLS if include_history else []), *symbols.values()]))
        with ThreadPoolExecutor(max_workers=PARALLEL_DOWNLOADS) as pool:
            downloads = dict(zip(wanted, pool.map(download, wanted)))

        for symbol, (history, _) in downloads.items():
            history_saved += _upsert_history_points(db, symbol, history.closes, "yahoo")
            if symbol not in BENCHMARK_YAHOO_SYMBOLS:
                upsert_split_events(db, symbol, history.splits)

        # Screener assets outside the portfolio: only the last price and the splits since the catalog are kept
        if include_history:
            known = set(downloads)
            catalog = [s for s in catalog_symbols() if s not in known]
            with ThreadPoolExecutor(max_workers=PARALLEL_DOWNLOADS) as pool:
                for symbol, history in zip(catalog, pool.map(lambda s: _fetch_yahoo_history(client, s, CATALOG_DATE), catalog)):
                    history_saved += _upsert_history_points(db, symbol, history.closes[-1:], "yahoo")
                    upsert_split_events(db, symbol, history.splits)

        for asset in assets:
            price = downloads[symbols[asset.id]][1] if asset.id in symbols else None
            if price is None:
                failed_assets.append(asset.ticker)
                continue
            asset.last_price = round(price, 6 if asset.asset_class == "cripto" else 2)
            asset.price_updated_at = now
            asset.price_source = "live"
            updated_assets += 1

    db.commit()
    return updated_assets, failed_assets, history_saved
