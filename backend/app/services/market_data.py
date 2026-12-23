from datetime import date, datetime, timezone
import httpx
from sqlalchemy.orm import Session

from app.models import Asset, HistoricalPrice, MarketIndicator

DEFAULT_INDICATORS = {
    "USD_BRL": 5.65,
    "CDI_ANNUAL": 12.15,
    "IPCA_ANNUAL": 4.65,
}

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


def infer_yahoo_symbol(ticker: str, asset_class: str) -> str | None:
    clean = ticker.strip().upper()
    if asset_class == "renda_fixa":
        return None
    if asset_class in ("acoes_br", "fiis"):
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


def _fetch_bcb_series_dated(client: httpx.Client, series_code: int, n: int = 400) -> list[tuple[date, float]]:
    url = f"https://api.bcb.gov.br/dados/serie/bcdata.sgs.{series_code}/dados/ultimos/{n}"
    try:
        resp = client.get(url, params={"formato": "json"}, timeout=10.0)
        if resp.status_code != 200:
            return []
        out: list[tuple[date, float]] = []
        for item in resp.json():
            if "data" in item and "valor" in item:
                d = datetime.strptime(item["data"], "%d/%m/%Y").date()
                v = float(item["valor"].replace(",", "."))
                out.append((d, v))
        return out
    except Exception:
        return []


def _fetch_yahoo_history(client: httpx.Client, symbol: str, range_str: str = "2y") -> list[tuple[date, float]]:
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    try:
        resp = client.get(url, params={"interval": "1d", "range": range_str}, timeout=10.0)
        if resp.status_code != 200:
            return []
        results = resp.json().get("chart", {}).get("result")
        if not results:
            return []
        timestamps = results[0].get("timestamp") or []
        closes = results[0].get("indicators", {}).get("quote", [{}])[0].get("close") or []
        by_date: dict[date, float] = {}
        for ts, close in zip(timestamps, closes):
            if close is None or float(close) <= 0:
                continue
            d = datetime.fromtimestamp(ts, tz=timezone.utc).date()
            by_date[d] = float(close)
        return sorted(by_date.items())
    except Exception:
        return []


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


def refresh_market_data(db: Session, include_history: bool = True) -> tuple[int, list[str], int]:
    """
    Refresh macro indicators (USD/BRL, CDI, IPCA) from BCB/Yahoo,
    live prices for all market-traded assets, and optional 2-year historical series.
    Gracefully preserves cached values if offline or rate-limited.
    """
    indicators = ensure_default_indicators(db)
    now = datetime.now(timezone.utc)
    updated_assets = 0
    failed_assets: list[str] = []
    history_saved = 0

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
        cdi_dated = _fetch_bcb_series_dated(client, 12, 500 if include_history else 1)
        if cdi_dated:
            cdi_daily_pct = cdi_dated[-1][1] / 100.0
            cdi_annual = ((1.0 + cdi_daily_pct) ** 252 - 1.0) * 100.0
            indicators["CDI_ANNUAL"].value = round(cdi_annual, 2)
            indicators["CDI_ANNUAL"].source = "bcb"
            indicators["CDI_ANNUAL"].updated_at = now
            if include_history:
                history_saved += _upsert_history_points(db, "BCB:CDI", cdi_dated, "bcb")

        # 3. IPCA monthly (serie 433) -> trailing 12 months accumulated
        ipca_dated = _fetch_bcb_series_dated(client, 433, 24 if include_history else 12)
        if len(ipca_dated) >= 12:
            acc = 1.0
            for _, m in ipca_dated[-12:]:
                acc *= 1.0 + m / 100.0
            indicators["IPCA_ANNUAL"].value = round((acc - 1.0) * 100.0, 2)
            indicators["IPCA_ANNUAL"].source = "bcb"
            indicators["IPCA_ANNUAL"].updated_at = now
            if include_history:
                history_saved += _upsert_history_points(db, "BCB:IPCA", ipca_dated, "bcb")

        # 4. Benchmarks history (^BVSP, ^GSPC, USDBRL=X)
        if include_history:
            for b_sym in BENCHMARK_YAHOO_SYMBOLS:
                pts = _fetch_yahoo_history(client, b_sym, "2y")
                history_saved += _upsert_history_points(db, b_sym, pts, "yahoo")

        # 5. Asset quotes + history
        assets = db.query(Asset).all()
        for asset in assets:
            if asset.asset_class == "renda_fixa":
                continue
            symbol = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class)
            if not symbol:
                continue
            if include_history:
                pts = _fetch_yahoo_history(client, symbol, "2y")
                if pts:
                    history_saved += _upsert_history_points(db, symbol, pts, "yahoo")
                    asset.last_price = round(pts[-1][1], 6 if asset.asset_class == "cripto" else 2)
                    asset.price_updated_at = now
                    asset.price_source = "live"
                    updated_assets += 1
                    continue

            price = _fetch_yahoo_price(client, symbol)
            if price is not None:
                asset.last_price = round(price, 6 if asset.asset_class == "cripto" else 2)
                asset.price_updated_at = now
                asset.price_source = "live"
                updated_assets += 1
            else:
                failed_assets.append(asset.ticker)

    db.commit()
    return updated_assets, failed_assets, history_saved
