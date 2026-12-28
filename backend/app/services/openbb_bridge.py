from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import importlib
import importlib.metadata
import math
import os
import threading
import time
from urllib.parse import urlparse
from fastapi import HTTPException
import httpx
from sqlalchemy.orm import Session, selectinload

from app.models import Asset, StudyChecklist
from app.schemas import (
    ComparePoint,
    CompareResponse,
    CompareSeriesItem,
    MacroTapeItem,
    MacroTapeResponse,
    OpenBBFundamentalsOut,
    OpenBBHistoryOut,
    OpenBBHistoryPoint,
    OpenBBNewsItem,
    OpenBBNewsOut,
    OpenBBQuoteOut,
    OpenBBStatusOut,
    TerminalPortfolioOverlay,
    TerminalDetailsOut,
    TerminalSnapshotOut,
    TerminalTradeMarker,
)
from app.services.fundamentals import CATALOG_SOURCE, Fundamentals
from app.services.http import CircuitBreaker, http_session, single_flight
from app.services.market_data import (
    CATALOG_DATE,
    HEADERS,
    YahooHistory,
    _fetch_yahoo_history,
    get_indicators_dict,
    infer_yahoo_symbol,
)
from app.services.market_universe import (
    find_market_entry,
    infer_currency_from_symbol,
    infer_market_asset_class,
    resolve_ticker_alias,
)
from app.services.news import sanitize_http_url
from app.services.portfolio import build_portfolio_summary
from app.services.screener import SCREENER_UNIVERSE
from app.services.technical import (
    compute_technical_series,
    compute_technical_summary,
    generate_synthetic_ohlcv,
)

# OpenBB Platform v5 (openbb>=5.0.0 / openbb-core>=2.0.0) provider-owned architecture
DEFAULT_OPENBB_PROVIDER = "nasdaq"
OPENBB_V5_EQUITY_PROVIDERS = ("nasdaq", "cboe", "sec", "tmx")
OPENBB_V5_MACRO_PROVIDERS = ("federal_reserve", "fred", "ecb")
OPENBB_V5_KNOWN_PROVIDERS = {
    "bls",
    "cboe",
    "cftc",
    "congress_gov",
    "deribit",
    "ecb",
    "eia",
    "famafrench",
    "federal_reserve",
    "finra",
    "fred",
    "imf",
    "jodi",
    "nasdaq",
    "news",
    "oecd",
    "sec",
    "tmx",
    "us_treasury",
    "usda",
    "ustreasury",
}
# Removed in OpenBB v5 (incompatible with openbb-core 2.x) -> clean v5 equivalents
LEGACY_V4_PROVIDER_MAP = {
    "yfinance": "nasdaq",
    "fmp": "nasdaq",
    "polygon": "cboe",
    "intrinio": "sec",
    "tiingo": "nasdaq",
    "alpha_vantage": "nasdaq",
    "benzinga": "nasdaq",
    "finviz": "nasdaq",
    "econdb": "federal_reserve",
}

DEFAULT_OPENBB_API_URL = os.getenv("OPENBB_API_URL", "http://127.0.0.1:6900").rstrip("/")
_ALLOWED_API_HOSTS = {
    "127.0.0.1",
    "localhost",
    "::1",
    *(
        h.strip().lower()
        for h in os.getenv("OPENBB_ALLOWED_HOSTS", "").split(",")
        if h.strip()
    ),
}
_REST_STATUS_CACHE: dict[str, tuple[float, dict]] = {}
_TTL_CACHE: dict[tuple, tuple[float, object]] = {}
PROVIDERS = CircuitBreaker()
LOCAL_CONNECT_TIMEOUT = 0.25  # the OpenBB server runs on this computer: it answers at once or it is off
STATUS_TTL_ON, STATUS_TTL_OFF = 300.0, 30.0
_CACHE_LOCK = threading.Lock()


def resolve_openbb_provider(
    provider: str | None,
    *,
    default: str = DEFAULT_OPENBB_PROVIDER,
    allowed: tuple[str, ...] | None = None,
) -> str:
    """Normalize provider names to OpenBB v5 provider-owned namespaces.

    Legacy OpenBB v4 providers (yfinance, fmp, polygon, intrinio, etc.) were
    removed in OpenBB v5 and are mapped cleanly to native v5 providers.
    """
    raw = (provider or default).strip().lower()
    if raw == "auto":
        return default
    mapped = LEGACY_V4_PROVIDER_MAP.get(raw, raw)
    if allowed is not None and mapped not in allowed:
        return default
    return mapped or default


def _format_symbol_for_v5(symbol: str, provider: str) -> str:
    """Format ticker symbols for specific OpenBB v5 provider conventions."""
    sym = symbol.strip().upper()
    if provider == "tmx":
        if sym.endswith(".TO"):
            sym = sym[:-3]
        elif sym.endswith(".V"):
            sym = sym[:-2]
        return sym.replace("-", ".")
    if provider == "nasdaq" and sym.endswith("-USD"):
        return sym[:-4]
    return sym


def _resolve_attr_path(root: object, dotted_path: str):
    """Safely traverse a nested attribute path on the OpenBB v5 `obb` client."""
    cur = root
    for part in dotted_path.split("."):
        cur = getattr(cur, part, None)
        if cur is None:
            return None
    return cur


def validate_openbb_api_url(api_url: str | None) -> str:
    """Restrict user-supplied OpenBB REST API URLs to local/whitelisted HTTP(S) hosts (SSRF guard)."""
    raw = (api_url or DEFAULT_OPENBB_API_URL).strip().rstrip("/")
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    if parsed.scheme.lower() not in ("http", "https") or host not in _ALLOWED_API_HOSTS:
        raise HTTPException(
            status_code=400,
            detail=(
                "URL da OpenBB API inválida ou não autorizada. Use localhost/127.0.0.1 "
                "ou adicione o host em OPENBB_ALLOWED_HOSTS."
            ),
        )
    return raw


def _cache_get(key: tuple, ttl_sec: float):
    now = time.monotonic()
    with _CACHE_LOCK:
        entry = _TTL_CACHE.get(key)
        if entry and (now - entry[0]) < ttl_sec:
            return entry[1]
    return None


def _cache_set(key: tuple, value: object) -> None:
    with _CACHE_LOCK:
        if len(_TTL_CACHE) > 512:
            _TTL_CACHE.clear()
        _TTL_CACHE[key] = (time.monotonic(), value)


def _load_obb_sdk():
    """Load the OpenBB v5 Python SDK (supports both full `openbb` 5.x and modular `openbb-core` 2.x)."""
    try:
        mod = importlib.import_module("openbb")
        obb = getattr(mod, "obb", None)
        if obb is None:
            return None, None
        version = None
        for pkg in ("openbb", "openbb-core"):
            try:
                version = importlib.metadata.version(pkg)
                break
            except Exception:
                continue
        return obb, (version or "5.0")
    except Exception:
        return None, None


def _inspect_sdk_capabilities(obb, version: str | None) -> tuple[str, list[str], bool]:
    """Detect OpenBB v5 providers and optional shared routers from a loaded `obb` instance."""
    providers: list[str] = []
    try:
        cov = getattr(obb, "coverage", None)
        cov_providers = getattr(cov, "providers", None)
        if isinstance(cov_providers, dict):
            providers = sorted(str(k) for k in cov_providers.keys())
    except Exception:
        pass

    if not providers:
        providers = sorted(p for p in OPENBB_V5_KNOWN_PROVIDERS if hasattr(obb, p))

    has_v5_ns = any(hasattr(obb, ns) for ns in ("nasdaq", "cboe", "sec", "tmx", "federal_reserve", "fred", "ecb"))
    has_routers = hasattr(obb, "equity") and hasattr(obb, "fixedincome")
    api_version = "v5" if (has_v5_ns or (version and version.startswith("5."))) else "v4"
    return api_version, providers, has_routers


@single_flight
def _probe_rest_api(api_url: str, force: bool = False) -> dict:
    """Probe an OpenBB Platform REST API (`openbb-api`) via `/openapi.json` and detect v5 namespaces."""
    now = time.monotonic()
    cached = _REST_STATUS_CACHE.get(api_url)
    if force:
        PROVIDERS.reset()
    elif cached and (now - cached[0]) < (STATUS_TTL_ON if cached[1]["reachable"] else STATUS_TTL_OFF):
        return cached[1]

    info = {
        "reachable": False,
        "api_version": "v5",
        "available_providers": [],
        "openbb_routers_installed": False,
    }
    try:
        with http_session(timeout=httpx.Timeout(2.0, connect=LOCAL_CONNECT_TIMEOUT)) as client:
            resp = client.get(f"{api_url}/openapi.json")
            if resp.status_code < 500:
                info["reachable"] = True
                try:
                    spec = resp.json()
                    paths = spec.get("paths") or {}
                    top_namespaces: set[str] = set()
                    for path in paths:
                        if path.startswith("/api/v1/"):
                            parts = path[len("/api/v1/"):].split("/")
                            if parts and parts[0]:
                                top_namespaces.add(parts[0])
                    v5_providers = sorted(top_namespaces & OPENBB_V5_KNOWN_PROVIDERS)
                    info["available_providers"] = v5_providers
                    info["openbb_routers_installed"] = "equity" in top_namespaces
                    if v5_providers:
                        info["api_version"] = "v5"
                    elif "equity" in top_namespaces:
                        info["api_version"] = "v4"
                except Exception:
                    pass
    except Exception:
        pass

    _REST_STATUS_CACHE[api_url] = (now, info)
    return info


def _check_rest_api(api_url: str, force: bool = False) -> bool:
    return bool(_probe_rest_api(api_url, force=force)["reachable"])


def get_openbb_status(api_url: str | None = None, force: bool = False) -> OpenBBStatusOut:
    url = validate_openbb_api_url(api_url)
    obb, version = _load_obb_sdk()
    if obb is not None:
        api_ver, providers, has_routers = _inspect_sdk_capabilities(obb, version)
        return OpenBBStatusOut(
            connected=True,
            mode="sdk",
            sdk_installed=True,
            sdk_version=version,
            api_version=api_ver,
            available_providers=providers,
            openbb_routers_installed=has_routers,
            api_url=url,
            api_reachable=False,
            message=(
                f"OpenBB {api_ver.upper()} Python SDK ({version}) ativo com "
                f"{len(providers)} provedores ({', '.join(providers[:5])}{'...' if len(providers) > 5 else ''})."
            ),
        )

    probe = _probe_rest_api(url, force=force)
    if probe["reachable"]:
        providers = probe["available_providers"]
        api_ver = probe["api_version"]
        return OpenBBStatusOut(
            connected=True,
            mode="rest_api",
            sdk_installed=False,
            sdk_version=None,
            api_version=api_ver,
            available_providers=providers,
            openbb_routers_installed=bool(probe["openbb_routers_installed"]),
            api_url=url,
            api_reachable=True,
            paused_providers=PROVIDERS.paused(),
            message=(
                f"Conectado ao OpenBB Platform {api_ver.upper()} REST API em {url}"
                + (f" ({len(providers)} provedores ativos)." if providers else ".")
            ),
        )

    return OpenBBStatusOut(
        connected=False,
        mode="fallback",
        sdk_installed=False,
        sdk_version=None,
        api_version="v5",
        available_providers=[],
        openbb_routers_installed=False,
        api_url=url,
        api_reachable=False,
        message=(
            "OpenBB v5 não detectado (SDK não instalado no backend e OpenBB Platform API offline em "
            f"{url}). Usando fallback Yahoo/BCB/Catálogo."
        ),
    )


def _extract_first_record(obb_response) -> dict:
    if obb_response is None:
        return {}
    if hasattr(obb_response, "to_dict"):
        data = obb_response.to_dict(orient="records")
        if isinstance(data, list) and data:
            return dict(data[0])
        if isinstance(data, dict):
            return data
    results = getattr(obb_response, "results", None)
    if isinstance(results, list) and results:
        first = results[0]
        if hasattr(first, "model_dump"):
            return first.model_dump()
        if isinstance(first, dict):
            return first
    if hasattr(results, "model_dump"):
        return results.model_dump()
    if isinstance(results, dict):
        return dict(results)
    return {}


def _extract_records_list(obb_response) -> list[dict]:
    if obb_response is None:
        return []
    if hasattr(obb_response, "to_dict"):
        data = obb_response.to_dict(orient="records")
        if isinstance(data, list):
            return [dict(row) for row in data]
    results = getattr(obb_response, "results", None)
    if isinstance(results, list):
        out: list[dict] = []
        for item in results:
            if hasattr(item, "model_dump"):
                out.append(item.model_dump())
            elif isinstance(item, dict):
                out.append(item)
        return out
    if hasattr(results, "model_dump"):
        return [results.model_dump()]
    if isinstance(results, dict):
        return [dict(results)]
    return []


def _to_float(val) -> float | None:
    if val is None or val == "":
        return None
    try:
        f = float(val)
        return None if f != f else f
    except Exception:
        return None


def _normalize_pct(val, *, from_decimal: bool = True) -> float | None:
    """
    Convert OpenBB v5 provider ratios (`x-frontend_multiply: 100`) to percentage points:
    - OpenBB v5 standard models (from_decimal=True) return ratios as normalized decimals
      (e.g. 0.21 -> 21.0%, 1.60 -> 160.0% ROE, 0.015 -> 1.5% change).
    - Already-percentage sources pass from_decimal=False.
    """
    f = _to_float(val)
    if f is None:
        return None
    if from_decimal:
        return round(f * 100.0, 2)
    return round(f, 2)


def _find_catalog_entry(symbol: str) -> dict | None:
    clean = symbol.strip().upper().replace(".SA", "").replace("-USD", "")
    for row in SCREENER_UNIVERSE:
        if row["ticker"].upper() == clean:
            return row
    return find_market_entry(symbol)


def _fetch_rest_results(
    api_url: str, path: str, params: dict | None = None, timeout: float = 10.0
) -> list[dict]:
    """Rows of an OpenBB REST route. Raises when the provider fails, or while it is paused for failing too much."""
    provider = path.removeprefix("/api/v1/").split("/")[0]
    PROVIDERS.check(provider)
    clean_params = {k: v for k, v in (params or {}).items() if v is not None}
    try:
        with http_session(timeout=httpx.Timeout(timeout, connect=LOCAL_CONNECT_TIMEOUT)) as client:
            resp = client.get(f"{api_url}{path}", params=clean_params)
    except httpx.ConnectError:
        _REST_STATUS_CACHE.pop(api_url, None)  # the server stopped: look for it again
        raise
    except httpx.TimeoutException:
        PROVIDERS.failed(provider)
        raise
    if resp.status_code == 204:
        return []  # the provider has nothing about this symbol
    if _provider_is_down(resp):
        PROVIDERS.failed(provider)
    resp.raise_for_status()
    PROVIDERS.answered(provider)
    results = resp.json().get("results")
    if isinstance(results, list):
        return [dict(r) for r in results if isinstance(r, dict)]
    return [results] if isinstance(results, dict) else []


def _provider_is_down(resp: httpx.Response) -> bool:
    """OpenBB answers 500 when the source refuses it, and 422 with plain text when the source sends no data at all.

    A 422 that lists fields, or a 400, is about the request: it says nothing of the source.
    """
    if resp.status_code >= 500:
        return True
    if resp.status_code != 422:
        return False
    try:
        detail = resp.json().get("detail")
    except ValueError:
        return False
    return isinstance(detail, list) and any(isinstance(d, str) for d in detail)


def fetch_rest_batch(fetch: Callable[..., list[dict]], api_url: str, requests: list[tuple[str, dict]]) -> list[list[dict]]:
    """Independent routes at the same time; the ones that fail come back empty."""

    def one(request: tuple[str, dict]) -> list[dict]:
        try:
            return fetch(api_url, *request)
        except Exception:  # providers raise anything from HTTP errors to validation errors
            return []

    with ThreadPoolExecutor(max_workers=max(1, len(requests))) as pool:
        return list(pool.map(one, requests))


def status_for_symbol(status: OpenBBStatusOut, sym: str) -> OpenBBStatusOut:
    """The providers of OpenBB do not cover B3: asking them only delays the answer of the other sources."""
    if status.mode != "fallback" and (sym.endswith(".SA") or sym == "^BVSP"):
        return status.model_copy(update={"mode": "fallback"})
    return status


def yahoo_price_and_change(result: dict) -> tuple[float | None, float | None]:
    """Return (price, % change since the previous session) from a Yahoo chart or spark result.

    ``chartPreviousClose`` is the close before the whole requested range, so it cannot be used for a daily change.
    """
    meta = result.get("meta") or {}
    price = _to_float(meta.get("regularMarketPrice"))
    quotes = (result.get("indicators") or {}).get("quote") or [{}]
    bars = [
        (ts, _to_float(close))
        for ts, close in zip(result.get("timestamp") or [], quotes[0].get("close") or [])
        if _to_float(close)
    ]
    traded_at = meta.get("regularMarketTime")
    if price is None or not bars or not traded_at:
        return price, None

    def local_day(ts: float) -> date:
        return datetime.fromtimestamp(ts + (meta.get("gmtoffset") or 0), tz=timezone.utc).date()

    earlier = [close for ts, close in bars if local_day(ts) < local_day(traded_at)]
    return price, round((price / earlier[-1] - 1.0) * 100.0, 2) if earlier else None


def fetch_market_facts(symbols: list[str]) -> dict[str, YahooHistory]:
    """Closes and splits since the catalog date, for assets the portfolio may not have. Failures are left out."""
    facts: dict[str, YahooHistory] = {}
    missing: list[str] = []
    for symbol in dict.fromkeys(symbols):
        cached = _cache_get(("market_facts", symbol), 600.0)
        if cached is None:
            missing.append(symbol)
        else:
            facts[symbol] = cached  # type: ignore[assignment]
    if missing:
        with http_session(HEADERS, follow_redirects=True) as client:
            with ThreadPoolExecutor(max_workers=6) as pool:
                for symbol, history in zip(missing, pool.map(lambda s: _fetch_yahoo_history(client, s, CATALOG_DATE), missing)):
                    if history.closes:
                        _cache_set(("market_facts", symbol), history)
                        facts[symbol] = history
    return facts


def with_stored_price(book: Fundamentals, quote: OpenBBQuoteOut) -> OpenBBQuoteOut:
    """Offline, the last price the app downloaded is better than the catalog one."""
    if quote.price is not None and "catalog_fallback" not in quote.provider:
        return quote
    row = book.row_for(quote.symbol, _find_catalog_entry(quote.symbol))
    stored = book.stored_price(row) if row and row["asset_class"] != "renda_fixa" else None
    return quote.model_copy(update={"price": stored, "change_pct": None, "provider": "último preço salvo"}) if stored else quote


def align_fundamentals(
    book: Fundamentals, fundamentals: OpenBBFundamentalsOut, symbol: str, price: float | None
) -> tuple[OpenBBFundamentalsOut, dict | None]:
    """Use the Screener figures. Also returns the row they came from.

    A live provider wins over the catalog, but not over the CVM report, which the Screener shows as well.
    """
    row = book.row_for(symbol, _find_catalog_entry(symbol))
    if row is None or row["asset_class"] in ("renda_fixa", "cripto"):
        return fundamentals, None
    price = price or book.stored_price(row) or row.get("price")
    if not price:
        return fundamentals, None
    facts = fetch_market_facts([symbol]).get(symbol)
    figures = book.effective(row, float(price), facts.splits if facts else ())
    source = figures["fundamentals_source"]
    if source == CATALOG_SOURCE and (fundamentals.mode != "fallback" or not row.get("price")):
        return fundamentals, None
    aligned = fundamentals.model_copy(
        update={
            "provider": source,
            "pe_ratio": figures.get("pe_ratio"),
            "pb_ratio": figures.get("pb_ratio"),
            "ev_ebitda": figures.get("ev_ebitda"),
            "dividend_yield_pct": figures.get("dividend_yield_pct"),
            "roe_pct": figures.get("roe_pct"),
            "roic_pct": figures.get("roic_pct"),
            "eps": figures.get("lpa"),
            "book_value_per_share": figures.get("vpa"),
            "debt_ebitda": figures.get("debt_ebitda"),
            "raw": {"source": source},
        }
    )
    return aligned, figures


def fetch_yahoo_dividends(sym: str) -> list[tuple[str, float]]:
    """(ex-date, amount per share) of the last two years, newest first."""
    try:
        with http_session(HEADERS, timeout=6.0, follow_redirects=True) as client:
            resp = client.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                params={"interval": "1d", "range": "2y", "events": "div"},
            )
            resp.raise_for_status()
            events = (resp.json()["chart"]["result"][0].get("events") or {}).get("dividends") or {}
        rows = [
            (datetime.fromtimestamp(e["date"], tz=timezone.utc).date().isoformat(), float(e["amount"]))
            for e in events.values()
        ]
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
        return []
    return sorted((r for r in rows if r[1] > 0), reverse=True)


def _resample_weekly(points: list[OpenBBHistoryPoint]) -> list[OpenBBHistoryPoint]:
    """Aggregate ascending daily OHLCV points into weekly candles (OpenBB v5 Nasdaq/Cboe are daily-only)."""
    if not points:
        return []
    buckets: dict[tuple[int, int], list[OpenBBHistoryPoint]] = {}
    order: list[tuple[int, int]] = []
    for p in points:
        try:
            iso = date.fromisoformat(p.date).isocalendar()
            key = (iso[0], iso[1])
        except ValueError:
            continue
        if key not in buckets:
            buckets[key] = []
            order.append(key)
        buckets[key].append(p)

    weekly: list[OpenBBHistoryPoint] = []
    for key in order:
        grp = buckets[key]
        opens = [x.open for x in grp if x.open is not None]
        highs = [x.high for x in grp if x.high is not None]
        lows = [x.low for x in grp if x.low is not None]
        vols = [x.volume for x in grp if x.volume is not None]
        weekly.append(
            OpenBBHistoryPoint(
                date=grp[-1].date,
                open=opens[0] if opens else grp[0].close,
                high=max(highs) if highs else max(x.close for x in grp),
                low=min(lows) if lows else min(x.close for x in grp),
                close=grp[-1].close,
                volume=round(sum(vols), 2) if vols else None,
            )
        )
    return weekly


def _v5_quote_providers_order(provider: str, sym: str) -> list[str]:
    """Select the ordered OpenBB v5 provider namespaces to query for an equity quote."""
    if sym.endswith(".TO") or sym.endswith(".V"):
        return ["tmx"]
    if provider == "cboe":
        return ["cboe", "nasdaq"]
    if provider == "tmx":
        return ["tmx", "nasdaq"]
    # SEC EDGAR has no live quote endpoint; fall back cleanly to Nasdaq -> Cboe
    return ["nasdaq", "cboe"]


def _call_v5_quote(mode: str, obb, url: str, sym: str, prv: str) -> tuple[dict, str]:
    """Execute a provider-owned OpenBB v5 quote command (`obb.<prv>.equity.quote` / `/api/v1/<prv>/equity/quote`)."""
    p_sym = _format_symbol_for_v5(sym, prv)
    if mode == "sdk" and obb is not None:
        fn = _resolve_attr_path(obb, f"{prv}.equity.quote")
        if callable(fn):
            try:
                rec = _extract_first_record(fn(symbol=p_sym))
                if rec:
                    return rec, prv
            except Exception:
                pass
    elif mode == "rest_api":
        try:
            rows = _fetch_rest_results(url, f"/api/v1/{prv}/equity/quote", {"symbol": p_sym})
            if rows:
                return rows[0], prv
        except Exception:
            pass
    return {}, prv


@single_flight
def fetch_openbb_quote(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
) -> OpenBBQuoteOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("quote", sym, prv, url)
    cached = _cache_get(cache_key, 45.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)

    # 1 & 2. OpenBB v5 SDK or Platform REST API (provider-owned namespaces)
    # The equity route would read BTC as a stock or ETF ticker, so crypto goes straight to Yahoo
    if status.mode in ("sdk", "rest_api") and not sym.endswith("-USD"):
        obb = _load_obb_sdk()[0] if status.mode == "sdk" else None
        for candidate_prv in _v5_quote_providers_order(prv, sym):
            rec, used_prv = _call_v5_quote(status.mode, obb, url, sym, candidate_prv)
            if rec:
                price = _to_float(
                    rec.get("last_price")
                    or rec.get("price")
                    or rec.get("close")
                    or rec.get("prev_close")
                )
                out = OpenBBQuoteOut(
                    symbol=sym,
                    provider=used_prv,
                    mode=status.mode,
                    name=rec.get("name") or rec.get("long_name"),
                    currency=rec.get("currency") or infer_currency_from_symbol(sym),
                    price=price,
                    change_pct=_normalize_pct(rec.get("change_percent"), from_decimal=True),
                    day_high=_to_float(rec.get("high")),
                    day_low=_to_float(rec.get("low")),
                    volume=_to_float(rec.get("volume")),
                    year_high=_to_float(rec.get("year_high")),
                    year_low=_to_float(rec.get("year_low")),
                    raw={k: str(v) for k, v in list(rec.items())[:20]},
                )
                _cache_set(cache_key, out)
                return out

    # 3. Fallback (Yahoo Finance Chart API -> Curated Catalog) — essential for B3 (.SA) & offline
    try:
        with http_session(HEADERS, timeout=5.0, follow_redirects=True) as client:
            resp = client.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                params={"interval": "1d", "range": "5d"},
            )
            if resp.status_code == 200:
                results = resp.json().get("chart", {}).get("result")
                if results:
                    meta = results[0].get("meta", {})
                    price, chg = yahoo_price_and_change(results[0])
                    out = OpenBBQuoteOut(
                        symbol=sym,
                        provider=f"{prv} (yahoo_fallback)",
                        mode="fallback",
                        name=meta.get("longName") or meta.get("shortName") or sym,
                        currency=meta.get("currency") or infer_currency_from_symbol(sym),
                        price=price,
                        change_pct=chg,
                        day_high=_to_float(meta.get("regularMarketDayHigh")),
                        day_low=_to_float(meta.get("regularMarketDayLow")),
                        volume=_to_float(meta.get("regularMarketVolume")),
                        year_high=_to_float(meta.get("fiftyTwoWeekHigh")),
                        year_low=_to_float(meta.get("fiftyTwoWeekLow")),
                        raw={"exchange": str(meta.get("exchangeName", "")), "source": "yahoo_fallback"},
                    )
                    _cache_set(cache_key, out)
                    return out
    except Exception:
        pass

    cat = _find_catalog_entry(sym)
    out = OpenBBQuoteOut(
        symbol=sym,
        provider=f"{prv} (catalog_fallback)" if cat else f"{prv} (unavailable)",
        mode="fallback",
        name=cat["name"] if cat else sym,
        currency=cat["currency"] if cat else infer_currency_from_symbol(sym),
        price=float(cat["price"]) if cat else None,
        change_pct=None,
        raw={"source": "catalog_fallback" if cat else "unavailable"},
    )
    _cache_set(cache_key, out)
    return out


@single_flight
def fetch_openbb_fundamentals(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    api_url: str | None = None,
) -> OpenBBFundamentalsOut:
    """Fetch fundamental ratios & valuation metrics via OpenBB v5 provider namespaces.

    In OpenBB v5, shared `equity.fundamental.metrics` was removed:
    - `tmx`: `tmx.equity.quote` directly returns P/E, P/B, ROE, DY, EPS, D/E, Market Cap.
    - `nasdaq` / `cboe`: combines `nasdaq.equity.quote` + `nasdaq.equity.fundamental.ratios`
      + `nasdaq.equity.fundamental.historical_eps`.
    - `sec`: derives EPS, ROE, Debt/Equity and P/E from `sec.income_statement` + `sec.balance_sheet`.
    """
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    if provider == "auto" and "nasdaq" in PROVIDERS.paused():
        prv = "sec"  # slower, but it answers; only US companies get here
    url = validate_openbb_api_url(api_url)
    cache_key = ("fundamentals", sym, prv, url)
    cached = _cache_get(cache_key, 300.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)

    if status.mode in ("sdk", "rest_api") and not sym.endswith("-USD"):
        obb = _load_obb_sdk()[0] if status.mode == "sdk" else None

        # TMX (TSX / Canadian stocks): single rich quote model carries most multiples
        if prv == "tmx" or sym.endswith(".TO") or sym.endswith(".V"):
            tmx_sym = _format_symbol_for_v5(sym, "tmx")
            rec: dict = {}
            if status.mode == "sdk" and obb is not None:
                fn = _resolve_attr_path(obb, "tmx.equity.quote")
                if callable(fn):
                    try:
                        rec = _extract_first_record(fn(symbol=tmx_sym))
                    except Exception:
                        pass
            elif status.mode == "rest_api":
                try:
                    rows = _fetch_rest_results(url, "/api/v1/tmx/equity/quote", {"symbol": tmx_sym})
                    if rows:
                        rec = rows[0]
                except Exception:
                    pass

            if rec:
                out = OpenBBFundamentalsOut(
                    symbol=sym,
                    provider="tmx",
                    mode=status.mode,
                    market_cap=_to_float(rec.get("market_cap")),
                    pe_ratio=_to_float(rec.get("pe") or rec.get("pe_ratio")),
                    pb_ratio=_to_float(rec.get("price_to_book") or rec.get("pb_ratio")),
                    ev_ebitda=None,
                    dividend_yield_pct=_normalize_pct(rec.get("div_yield") or rec.get("dividend_yield"), from_decimal=True),
                    roe_pct=_normalize_pct(rec.get("return_on_equity"), from_decimal=True),
                    roic_pct=None,
                    eps=_to_float(rec.get("eps")),
                    book_value_per_share=None,
                    debt_to_equity=_to_float(rec.get("debt_to_equity")),
                    debt_ebitda=None,
                    raw={k: str(v) for k, v in list(rec.items())[:25]},
                )
                _cache_set(cache_key, out)
                return out

        # SEC EDGAR (v5 `obb.sec.*`): compute EPS, ROE, Debt/Equity & P/E from audited filings
        if prv == "sec":
            inc_rec: dict = {}
            bal_rec: dict = {}
            if status.mode == "sdk" and obb is not None:
                fn_inc = _resolve_attr_path(obb, "sec.income_statement")
                fn_bal = _resolve_attr_path(obb, "sec.balance_sheet")
                try:
                    if callable(fn_inc):
                        inc_rec = _extract_first_record(fn_inc(symbol=sym, period="annual", limit=1))
                except Exception:
                    pass
                try:
                    if callable(fn_bal):
                        bal_rec = _extract_first_record(fn_bal(symbol=sym, period="annual", limit=1))
                except Exception:
                    pass
            elif status.mode == "rest_api":
                latest = {"symbol": sym, "period": "annual", "limit": 1}
                r_inc, r_bal = fetch_rest_batch(
                    _fetch_rest_results, url, [("/api/v1/sec/income_statement", latest), ("/api/v1/sec/balance_sheet", latest)]
                )
                inc_rec = r_inc[0] if r_inc else {}
                bal_rec = r_bal[0] if r_bal else {}

            if inc_rec or bal_rec:
                eps_val = _to_float(inc_rec.get("diluted_eps") or inc_rec.get("basic_eps") or inc_rec.get("basic_diluted_eps"))
                ni = _to_float(inc_rec.get("net_income") or inc_rec.get("net_income_to_common"))
                eq = _to_float(
                    bal_rec.get("total_equity")
                    or bal_rec.get("total_common_equity")
                    or bal_rec.get("total_equity_and_noncontrolling_interests")
                )
                st_debt = _to_float(bal_rec.get("short_term_debt") or bal_rec.get("current_portion_of_long_term_debt"))
                lt_debt = _to_float(bal_rec.get("long_term_debt"))
                tot_debt = (
                    (st_debt or 0.0) + (lt_debt or 0.0)
                    if (st_debt is not None or lt_debt is not None)
                    else None
                )
                roe_pct = round((ni / eq) * 100.0, 2) if (ni is not None and eq is not None and eq > 0) else None
                d_to_e = round(tot_debt / eq, 2) if (tot_debt is not None and eq is not None and eq > 0) else None
                q_live = _call_v5_quote(status.mode, obb, url, sym, "nasdaq")[0]
                px = _to_float(q_live.get("last_price") or q_live.get("close"))
                pe = round(px / eps_val, 2) if (px and eps_val and eps_val > 0) else None
                out = OpenBBFundamentalsOut(
                    symbol=sym,
                    provider="sec",
                    mode=status.mode,
                    market_cap=_to_float(q_live.get("market_cap")),
                    pe_ratio=pe,
                    pb_ratio=None,
                    ev_ebitda=None,
                    dividend_yield_pct=_normalize_pct(q_live.get("dividend_yield"), from_decimal=True),
                    roe_pct=roe_pct,
                    roic_pct=None,
                    eps=round(eps_val, 2) if eps_val is not None else None,
                    book_value_per_share=None,
                    debt_to_equity=d_to_e,
                    debt_ebitda=None,
                    raw={
                        "source": "sec_v5",
                        **{k: str(v) for k, v in list(inc_rec.items())[:10]},
                    },
                )
                _cache_set(cache_key, out)
                return out

        # Nasdaq (default v5 keyless provider; also used when provider == "cboe")
        q_rec, _ = _call_v5_quote(status.mode, obb, url, sym, "nasdaq")
        ratios_rec: dict = {}
        eps_rows: list[dict] = []
        if status.mode == "sdk" and obb is not None:
            fn_rat = _resolve_attr_path(obb, "nasdaq.equity.fundamental.ratios")
            fn_eps = _resolve_attr_path(obb, "nasdaq.equity.fundamental.historical_eps")
            try:
                if callable(fn_rat):
                    ratios_rec = _extract_first_record(fn_rat(symbol=sym, period="annual", limit=1))
            except Exception:
                pass
            try:
                if callable(fn_eps):
                    eps_rows = _extract_records_list(fn_eps(symbol=sym))
            except Exception:
                pass
        elif status.mode == "rest_api":
            r_rat, eps_rows = fetch_rest_batch(_fetch_rest_results, url, [
                ("/api/v1/nasdaq/equity/fundamental/ratios", {"symbol": sym, "period": "annual", "limit": 1}),
                ("/api/v1/nasdaq/equity/fundamental/historical_eps", {"symbol": sym}),
            ])
            ratios_rec = r_rat[0] if r_rat else {}

        if q_rec or ratios_rec or eps_rows:
            eps_vals = [_to_float(r.get("eps_actual")) for r in eps_rows[:4]]
            valid_eps = [e for e in eps_vals if e is not None]
            ttm_eps = round(sum(valid_eps), 2) if len(valid_eps) >= 4 else (round(valid_eps[0], 2) if valid_eps else None)
            px = _to_float(q_rec.get("last_price") or q_rec.get("close"))
            pe = round(px / ttm_eps, 2) if (px and ttm_eps and ttm_eps > 0) else None
            merged_raw = {**q_rec, **ratios_rec}
            out = OpenBBFundamentalsOut(
                symbol=sym,
                provider="nasdaq",
                mode=status.mode,
                market_cap=_to_float(q_rec.get("market_cap")),
                pe_ratio=pe,
                pb_ratio=None,
                ev_ebitda=None,
                dividend_yield_pct=_normalize_pct(q_rec.get("dividend_yield"), from_decimal=True),
                roe_pct=_normalize_pct(ratios_rec.get("return_on_equity"), from_decimal=True),
                roic_pct=None,
                eps=ttm_eps,
                book_value_per_share=None,
                debt_to_equity=None,
                debt_ebitda=None,
                raw={k: str(v) for k, v in list(merged_raw.items())[:25]},
            )
            _cache_set(cache_key, out)
            return out

    cat = _find_catalog_entry(sym)
    if cat:
        out = OpenBBFundamentalsOut(
            symbol=sym,
            provider=f"{prv} (catalog_fallback)",
            mode="fallback",
            market_cap=None,
            pe_ratio=cat.get("pe_ratio"),
            pb_ratio=cat.get("pb_ratio"),
            ev_ebitda=cat.get("ev_ebitda"),
            dividend_yield_pct=cat.get("dividend_yield_pct"),
            roe_pct=cat.get("roe_pct"),
            roic_pct=cat.get("roic_pct"),
            eps=cat.get("lpa"),
            book_value_per_share=cat.get("vpa"),
            debt_to_equity=None,
            debt_ebitda=cat.get("debt_ebitda"),
            raw={"source": "catalog_fallback", "sector": cat["sector"]},
        )
        _cache_set(cache_key, out)
        return out

    out = OpenBBFundamentalsOut(
        symbol=sym,
        provider=f"{prv} (unavailable)",
        mode="fallback",
        raw={"source": "unavailable"},
    )
    _cache_set(cache_key, out)
    return out


@single_flight
def fetch_openbb_history(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    days: int = 90,
    interval: str = "1d",
    api_url: str | None = None,
) -> OpenBBHistoryOut:
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    url = validate_openbb_api_url(api_url)
    cache_key = ("history", sym, prv, days, interval, url)
    cached = _cache_get(cache_key, 60.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)
    start_str = (date.today() - timedelta(days=days)).isoformat()

    def _rows_to_points(rows: list[dict], *, needs_weekly_resample: bool = False) -> list[OpenBBHistoryPoint]:
        by_date: dict[str, OpenBBHistoryPoint] = {}
        for r in rows:
            close = _to_float(r.get("close"))
            d = r.get("date")
            if close is None or not d:
                continue
            d_str = str(d)[:10]
            by_date[d_str] = OpenBBHistoryPoint(
                date=d_str,
                open=_to_float(r.get("open")),
                high=_to_float(r.get("high")),
                low=_to_float(r.get("low")),
                close=round(close, 4),
                volume=_to_float(r.get("volume")),
            )
        pts = [by_date[k] for k in sorted(by_date.keys())]
        if needs_weekly_resample and interval == "1wk":
            return _resample_weekly(pts)
        return pts

    # 1 & 2. OpenBB v5 SDK or Platform REST API (provider-owned historical routers)
    if status.mode in ("sdk", "rest_api"):
        obb = _load_obb_sdk()[0] if status.mode == "sdk" else None
        is_crypto = sym.endswith("-USD")
        candidates = ["nasdaq"] if is_crypto else _v5_quote_providers_order(prv, sym)

        for cand in candidates:
            p_sym = _format_symbol_for_v5(sym, cand)
            if cand == "nasdaq" and is_crypto:
                sdk_path = "nasdaq.crypto.historical"
                rest_path = "/api/v1/nasdaq/crypto/historical"
                call_params = {"symbol": p_sym, "start_date": start_str}
                needs_resample = True
            elif cand == "nasdaq":
                sdk_path = "nasdaq.equity.historical"
                rest_path = "/api/v1/nasdaq/equity/historical"
                # Nasdaq v5 historical does NOT accept `interval` (daily only)
                call_params = {"symbol": p_sym, "start_date": start_str}
                needs_resample = True
            elif cand == "cboe":
                sdk_path = "cboe.equity.historical"
                rest_path = "/api/v1/cboe/equity/historical"
                # Cboe v5 historical accepts only '1d' or '1m' (never '1wk')
                call_params = {"symbol": p_sym, "start_date": start_str, "interval": "1d"}
                needs_resample = True
            else:
                sdk_path = "tmx.equity.historical"
                rest_path = "/api/v1/tmx/equity/historical"
                call_params = {"symbol": p_sym, "start_date": start_str, "interval": "1W" if interval == "1wk" else interval}
                needs_resample = False

            raw_rows: list[dict] = []
            if status.mode == "sdk" and obb is not None:
                fn = _resolve_attr_path(obb, sdk_path)
                if callable(fn):
                    try:
                        raw_rows = _extract_records_list(fn(**call_params))
                    except Exception:
                        pass
            elif status.mode == "rest_api":
                try:
                    raw_rows = _fetch_rest_results(url, rest_path, call_params)
                except Exception:
                    pass

            pts = _rows_to_points(raw_rows, needs_weekly_resample=needs_resample)
            if pts:
                out = OpenBBHistoryOut(symbol=sym, provider=cand, mode=status.mode, points=pts)
                _cache_set(cache_key, out)
                return out

    # 3. Fallback: Yahoo Finance Chart API (essential for B3 .SA & non-US exchanges)
    try:
        if days <= 35:
            range_str = "1mo"
        elif days <= 95:
            range_str = "3mo"
        elif days <= 190:
            range_str = "6mo"
        elif days <= 370:
            range_str = "1y"
        elif days <= 740:
            range_str = "2y"
        else:
            range_str = "5y"
        with http_session(HEADERS, timeout=6.0, follow_redirects=True) as client:
            resp = client.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                params={"interval": interval, "range": range_str},
            )
            if resp.status_code == 200:
                results = resp.json().get("chart", {}).get("result")
                if results:
                    ts_list = results[0].get("timestamp") or []
                    q = results[0].get("indicators", {}).get("quote", [{}])[0]
                    closes = q.get("close") or []
                    opens = q.get("open") or []
                    highs = q.get("high") or []
                    lows = q.get("low") or []
                    vols = q.get("volume") or []
                    pts: list[OpenBBHistoryPoint] = []
                    for i, ts in enumerate(ts_list):
                        c = _to_float(closes[i] if i < len(closes) else None)
                        if c is None:
                            continue
                        d_str = datetime.fromtimestamp(ts, tz=timezone.utc).date().isoformat()
                        pts.append(
                            OpenBBHistoryPoint(
                                date=d_str,
                                open=_to_float(opens[i] if i < len(opens) else None),
                                high=_to_float(highs[i] if i < len(highs) else None),
                                low=_to_float(lows[i] if i < len(lows) else None),
                                close=round(c, 4),
                                volume=_to_float(vols[i] if i < len(vols) else None),
                            )
                        )
                    if pts:
                        out = OpenBBHistoryOut(
                            symbol=sym,
                            provider=f"{prv} (yahoo_fallback)",
                            mode="fallback",
                            points=pts,
                        )
                        _cache_set(cache_key, out)
                        return out
    except Exception:
        pass

    # Deterministic synthetic OHLCV fallback ONLY for known catalog or macro benchmark symbols
    cat = _find_catalog_entry(sym)
    anchor_defaults = {
        "^BVSP": 128500.0,
        "^GSPC": 5980.0,
        "USDBRL=X": 5.65,
        "BTC-USD": 94500.0,
        "ETH-USD": 3450.0,
        "SOL-USD": 212.0,
    }
    anchor = float(cat["price"]) if cat else anchor_defaults.get(sym)
    if anchor is None:
        out = OpenBBHistoryOut(
            symbol=sym,
            provider=f"{prv} (unavailable)",
            mode="fallback",
            points=[],
        )
        _cache_set(cache_key, out)
        return out

    syn_pts = generate_synthetic_ohlcv(sym, anchor_price=anchor, days=days, interval=interval)
    out = OpenBBHistoryOut(
        symbol=sym,
        provider=f"{prv} (synthetic_fallback)",
        mode="fallback",
        points=syn_pts,
    )
    _cache_set(cache_key, out)
    return out


@single_flight
def fetch_openbb_news(
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    limit: int = 5,
    api_url: str | None = None,
) -> OpenBBNewsOut:
    """Fetch company news via OpenBB v5 `openbb-news` (`obb.news.company`, providers: nasdaq/tmx)."""
    sym = resolve_ticker_alias(symbol)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    news_prv = "tmx" if (prv == "tmx" or sym.endswith(".TO") or sym.endswith(".V")) else "nasdaq"
    p_sym = _format_symbol_for_v5(sym, news_prv)
    url = validate_openbb_api_url(api_url)
    cache_key = ("news", sym, news_prv, limit, url)
    cached = _cache_get(cache_key, 120.0)
    if cached is not None:
        return cached.model_copy(deep=True)  # type: ignore[union-attr]

    status = status_for_symbol(get_openbb_status(url), sym)

    def _rows_to_news(rows: list[dict]) -> list[OpenBBNewsItem]:
        items: list[OpenBBNewsItem] = []
        for r in rows[:limit]:
            title = str(r.get("title") or "").strip()
            link = sanitize_http_url(str(r.get("url") or r.get("link") or ""))
            if not title or not link:
                continue
            items.append(
                OpenBBNewsItem(
                    title=title,
                    url=link,
                    source=str(r.get("publisher") or r.get("source") or news_prv),
                    published_at=str(r.get("date") or r.get("published_utc") or "") or None,
                )
            )
        return items

    if status.mode == "sdk":
        obb, _ = _load_obb_sdk()
        fn = _resolve_attr_path(obb, "news.company")
        if callable(fn):
            try:
                items = _rows_to_news(_extract_records_list(fn(symbol=p_sym, limit=limit, provider=news_prv)))
                if items:
                    out = OpenBBNewsOut(symbol=sym, provider=news_prv, mode="sdk", items=items)
                    _cache_set(cache_key, out)
                    return out
            except Exception:
                pass

    if status.mode == "rest_api":
        try:
            rows = _fetch_rest_results(
                url,
                "/api/v1/news/company",
                {"symbol": p_sym, "limit": limit, "provider": news_prv},
            )
            items = _rows_to_news(rows)
            if items:
                out = OpenBBNewsOut(symbol=sym, provider=news_prv, mode="rest_api", items=items)
                _cache_set(cache_key, out)
                return out
        except Exception:
            pass

    # Fallback: Yahoo search news
    try:
        with http_session(HEADERS, timeout=5.0, follow_redirects=True) as client:
            resp = client.get(
                "https://query1.finance.yahoo.com/v1/finance/search",
                params={"q": sym, "quotesCount": 0, "newsCount": limit},
            )
            if resp.status_code == 200:
                news_list = resp.json().get("news") or []
                items: list[OpenBBNewsItem] = []
                for n in news_list:
                    title = str(n.get("title", "")).strip()
                    safe_link = sanitize_http_url(str(n.get("link", "")))
                    if not title or not safe_link:
                        continue
                    items.append(
                        OpenBBNewsItem(
                            title=title,
                            url=safe_link,
                            source=str(n.get("publisher", "Yahoo Finance")),
                            published_at=datetime.fromtimestamp(
                                n["providerPublishTime"], tz=timezone.utc
                            ).isoformat()
                            if n.get("providerPublishTime")
                            else None,
                        )
                    )
                out = OpenBBNewsOut(
                    symbol=sym,
                    provider=f"{prv} (yahoo_fallback)",
                    mode="fallback",
                    items=items,
                )
                _cache_set(cache_key, out)
                return out
    except Exception:
        pass

    out = OpenBBNewsOut(symbol=sym, provider=f"{prv} (fallback)", mode="fallback", items=[])
    _cache_set(cache_key, out)
    return out


COMPARE_COLORS = ["#f59e0b", "#38bdf8", "#a78bfa", "#34d399", "#fb7185"]


def _resolve_portfolio_overlay(db: Session, symbol: str) -> TerminalPortfolioOverlay:
    sym_up = symbol.strip().upper()
    clean = sym_up.replace(".SA", "").replace("-USD", "")

    assets = (
        db.query(Asset)
        .options(selectinload(Asset.transactions))
        .all()
    )
    matched_asset: Asset | None = None
    for a in assets:
        if a.ticker.upper() == clean or (a.yahoo_symbol and a.yahoo_symbol.upper() == sym_up):
            matched_asset = a
            break

    if not matched_asset:
        return TerminalPortfolioOverlay(in_portfolio=False)

    summary = build_portfolio_summary(db)
    holding = next((h for h in summary.holdings if h.asset_id == matched_asset.id), None)
    ck = db.get(StudyChecklist, matched_asset.id)

    markers: list[TerminalTradeMarker] = []
    for tx in sorted(matched_asset.transactions, key=lambda t: (t.trade_date, t.id)):
        if tx.tx_type in ("buy", "sell"):
            label = f"{'C' if tx.tx_type == 'buy' else 'V'} {tx.quantity:g} @ {tx.unit_price:.2f}"
            markers.append(
                TerminalTradeMarker(
                    date=tx.trade_date.isoformat(),
                    tx_type=tx.tx_type,  # type: ignore[arg-type]
                    quantity=tx.quantity,
                    unit_price=tx.unit_price,
                    label=label,
                )
            )

    return TerminalPortfolioOverlay(
        in_portfolio=True,
        asset_id=matched_asset.id,
        ticker=matched_asset.ticker,
        asset_class=matched_asset.asset_class,
        quantity=holding.quantity if holding else 0.0,
        avg_price_native=holding.avg_price_native if holding and holding.quantity > 0 else None,
        current_value_brl=holding.current_value_brl if holding else 0.0,
        pnl_brl=holding.pnl_brl if holding else 0.0,
        pnl_pct=holding.pnl_pct if holding else 0.0,
        weight_pct=holding.current_weight_pct if holding else 0.0,
        target_weight_pct=holding.target_weight_pct if holding else 0.0,
        fair_price=ck.fair_price if ck else None,
        thesis_notes=matched_asset.thesis_notes,
        markers=markers,
    )


def _terminal_symbol(db: Session, symbol: str, include_portfolio: bool) -> str:
    sym = resolve_ticker_alias(symbol)
    if include_portfolio:
        # Auto-resolve bare portfolio ticker (e.g. WEGE3 -> WEGE3.SA, BTC -> BTC-USD)
        asset = db.query(Asset).filter(Asset.ticker == sym).first()
        if asset and asset.asset_class != "renda_fixa":
            return asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency) or sym
    return sym


def _fair_prices(sym: str, fundamentals: OpenBBFundamentalsOut, figures: dict | None, price: float | None) -> tuple[float | None, float | None]:
    """(Graham, Bazin)."""
    eps, bvps = fundamentals.eps, fundamentals.book_value_per_share
    if figures is not None:
        dpa = figures.get("dpa_12m")
    elif price and fundamentals.dividend_yield_pct:
        dpa = round(price * fundamentals.dividend_yield_pct / 100.0, 4)
    else:
        dpa = None
    graham = round(math.sqrt(22.5 * eps * bvps), 2) if (eps and bvps and eps > 0 and bvps > 0) else None
    bazin_rate = 0.08 if infer_market_asset_class(sym) == "fiis" else 0.06
    return graham, round(dpa / bazin_rate, 2) if (dpa and dpa > 0) else None


def fetch_terminal_details(
    db: Session,
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    include_portfolio: bool = True,
    api_url: str | None = None,
) -> TerminalDetailsOut:
    """Indicators and news, asked for apart so that the chart does not wait for them."""
    url = validate_openbb_api_url(api_url)
    sym = _terminal_symbol(db, symbol, include_portfolio)
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_quote = pool.submit(fetch_openbb_quote, sym, provider, url)
        f_fund = pool.submit(fetch_openbb_fundamentals, sym, provider, url)
        f_news = pool.submit(fetch_openbb_news, sym, provider, 6, url)
        quote, fundamentals, news = f_quote.result(), f_fund.result(), f_news.result()
    if quote.price is None:
        points = fetch_openbb_history(sym, provider, 365, "1d", url).points
        quote.price = points[-1].close if points else None
    book = Fundamentals(db)
    price = with_stored_price(book, quote).price
    fundamentals, figures = align_fundamentals(book, fundamentals, sym, price)
    graham, bazin = _fair_prices(sym, fundamentals, figures, price)
    return TerminalDetailsOut(symbol=sym, fundamentals=fundamentals, graham_fair_price=graham, bazin_fair_price=bazin, news=news)


def fetch_terminal_snapshot(
    db: Session,
    symbol: str,
    provider: str = DEFAULT_OPENBB_PROVIDER,
    days: int = 365,
    interval: str = "1d",
    include_portfolio: bool = True,
    api_url: str | None = None,
    only_chart: bool = False,
) -> TerminalSnapshotOut:
    url = validate_openbb_api_url(api_url)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    sym = _terminal_symbol(db, symbol, include_portfolio)

    status = get_openbb_status(url)

    details: TerminalDetailsOut | None = None
    with ThreadPoolExecutor(max_workers=2) as pool:
        f_quote = pool.submit(fetch_openbb_quote, sym, provider, url)
        f_hist = pool.submit(fetch_openbb_history, sym, provider, days, interval, url)
        if not only_chart:
            details = fetch_terminal_details(db, sym, provider, False, url)
        quote = f_quote.result()
        history = f_hist.result()

    technicals = compute_technical_series(history.points)
    tech_summary = compute_technical_summary(history.points, technicals)
    overlay = _resolve_portfolio_overlay(db, sym) if include_portfolio else TerminalPortfolioOverlay(in_portfolio=False)

    # Enrich quote from history if needed
    if quote.price is None and history.points:
        quote.price = history.points[-1].close
    if quote.change_pct is None and len(history.points) >= 2:
        prev_c = history.points[-2].close
        last_c = history.points[-1].close
        if prev_c > 0:
            quote.change_pct = round(((last_c / prev_c) - 1.0) * 100.0, 2)

    quote = with_stored_price(Fundamentals(db), quote)
    cat = _find_catalog_entry(sym)
    found = bool(quote.price is not None or history.points or cat is not None)
    if not found:
        data_origin = "unavailable"
    elif history.mode in ("sdk", "rest_api") or "yahoo_fallback" in history.provider:
        data_origin = "live"
    elif "synthetic_fallback" in history.provider:
        data_origin = "synthetic"
    else:
        data_origin = "reference"

    return TerminalSnapshotOut(
        symbol=sym,
        provider=prv,
        status=status,
        quote=quote,
        fundamentals=details.fundamentals if details else None,
        history=history,
        technicals=technicals,
        technical_summary=tech_summary,
        news=details.news if details else None,
        portfolio_overlay=overlay,
        graham_fair_price=details.graham_fair_price if details else None,
        bazin_fair_price=details.bazin_fair_price if details else None,
        strengths=cat.get("strengths", []) if cat else [],
        risks=cat.get("risks", []) if cat else [],
        found=found,
        data_origin=data_origin,  # type: ignore[arg-type]
        asset_class=infer_market_asset_class(sym),
    )


def fetch_compare_series(
    symbols: list[str],
    provider: str = DEFAULT_OPENBB_PROVIDER,
    days: int = 365,
    api_url: str | None = None,
) -> CompareResponse:
    url = validate_openbb_api_url(api_url)
    prv = resolve_openbb_provider(provider, allowed=OPENBB_V5_EQUITY_PROVIDERS)
    resolved_syms: list[str] = []
    for raw_sym in symbols[:5]:
        s = resolve_ticker_alias(raw_sym)
        if s and s not in resolved_syms:
            resolved_syms.append(s)

    if not resolved_syms:
        return CompareResponse(days=days, series=[])

    with ThreadPoolExecutor(max_workers=min(5, len(resolved_syms))) as pool:
        futures = [
            (sym, pool.submit(fetch_openbb_history, sym, prv, days, "1d", url))
            for sym in resolved_syms
        ]
        raw_histories: list[tuple[str, list[OpenBBHistoryPoint]]] = []
        for sym, fut in futures:
            hist = fut.result()
            if hist.points:
                by_d = {p.date: p for p in hist.points if p.close > 0}
                ordered = [by_d[d] for d in sorted(by_d.keys())]
                if ordered:
                    raw_histories.append((sym, ordered))

    if not raw_histories:
        return CompareResponse(days=days, series=[])

    # Align all assets (B3 / NYSE / 24/7 Crypto) to the exact same common baseline start date
    common_start = max(pts[0].date for _, pts in raw_histories)
    union_dates = sorted({p.date for _, pts in raw_histories for p in pts if p.date >= common_start})
    if not union_dates:
        return CompareResponse(days=days, series=[])

    series: list[CompareSeriesItem] = []
    for idx, (sym, ordered) in enumerate(raw_histories):
        p_idx = 0
        last_close: float | None = None
        while p_idx < len(ordered) and ordered[p_idx].date <= common_start:
            last_close = ordered[p_idx].close
            p_idx += 1
        if last_close is None or last_close <= 0:
            last_close = ordered[0].close
        base = last_close
        if base <= 0:
            continue

        pts: list[ComparePoint] = []
        for d in union_dates:
            while p_idx < len(ordered) and ordered[p_idx].date <= d:
                last_close = ordered[p_idx].close
                p_idx += 1
            pts.append(
                ComparePoint(
                    date=d,
                    return_pct=round(((last_close / base) - 1.0) * 100.0, 2),
                )
            )

        series.append(
            CompareSeriesItem(
                symbol=sym,
                label=sym.replace(".SA", ""),
                color=COMPARE_COLORS[idx % len(COMPARE_COLORS)],
                total_return_pct=pts[-1].return_pct if pts else 0.0,
                points=pts,
            )
        )
    return CompareResponse(days=days, series=series)


def fetch_macro_tape(db: Session, api_url: str | None = None) -> MacroTapeResponse:
    url = validate_openbb_api_url(api_url)
    ind_vals, _, _ = get_indicators_dict(db)

    tape_defs = [
        ("USDBRL=X", "USD/BRL", "fx", "R$"),
        ("^BVSP", "IBOV", "index", "pts"),
        ("^GSPC", "S&P 500", "index", "pts"),
        ("BTC-USD", "BTC", "crypto", "US$"),
    ]
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {
            sym: pool.submit(fetch_openbb_quote, sym, DEFAULT_OPENBB_PROVIDER, url)
            for sym, _, _, _ in tape_defs
        }
        quotes = {sym: fut.result() for sym, fut in futs.items()}

    items: list[MacroTapeItem] = [
        MacroTapeItem(
            symbol="CDI",
            label="CDI a.a.",
            price=round(ind_vals["CDI_ANNUAL"], 2),
            change_pct=None,
            unit="%",
            category="rate",
        ),
        MacroTapeItem(
            symbol="IPCA",
            label="IPCA 12m",
            price=round(ind_vals["IPCA_ANNUAL"], 2),
            change_pct=None,
            unit="%",
            category="rate",
        ),
    ]

    for sym, label, cat, unit in tape_defs:
        q = quotes[sym]
        is_live_q = q.mode in ("sdk", "rest_api") or "yahoo_fallback" in q.provider
        price = q.price if is_live_q else None
        if price is None and sym == "USDBRL=X":
            price = ind_vals["USD_BRL"]
        if price is None:
            continue  # no source, no number
        items.append(
            MacroTapeItem(
                symbol=sym,
                label=label,
                price=round(price, 2),
                change_pct=q.change_pct if is_live_q else None,
                unit=unit,
                category=cat,  # type: ignore[arg-type]
            )
        )

    return MacroTapeResponse(items=items)
