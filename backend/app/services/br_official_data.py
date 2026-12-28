"""Official Brazilian public financial data feeds (keyless, zero-cost):

1. Tesouro Transparente CSV (Tesouro Nacional):
   Daily Tesouro Direto rates: nominal (Prefixado) and real (IPCA+) curves + Fisher implied inflation (breakeven).
2. Banco Central do Brasil — Olinda OData API:
   Live Boletim Focus consensus expectations (IPCA, Selic, PIB Total, Câmbio) for the next 4 years.

Without a source, the result is empty and marked "unavailable"; nothing is estimated.
"""

from datetime import date, datetime
from itertools import islice
import json
import threading
import time
from urllib.parse import quote, urlencode

import httpx
from sqlalchemy.orm import Session

from app.models import SourceSnapshot
from app.schemas import FocusExpectationRow
from app.services.http import http_session, single_flight
from app.services.market_data import HEADERS

TESOURO_URL = (
    "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3"
    "/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv"
)
TESOURO_HEAD_LINES = 300  # the file has every day since 2002 (15 MB), newest first
TESOURO_MAX_AGE_DAYS = 15

BCB_FOCUS_URL = (
    "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais"
)

_CACHE_LOCK = threading.Lock()
_BR_CACHE: dict[str, tuple[float, object]] = {}


def _cache_get(key: str, ttl: float):
    now = time.monotonic()
    with _CACHE_LOCK:
        item = _BR_CACHE.get(key)
        if item and (now - item[0]) < ttl:
            return item[1]
    return None


def _cache_set(key: str, val: object) -> None:
    with _CACHE_LOCK:
        _BR_CACHE[key] = (time.monotonic(), val)


def _interpolate_curve(points: list[tuple[float, float]], target_years: float) -> float | None:
    """Linearly interpolate a yield curve across sorted (years, rate_pct) vertices with clamped extrapolation."""
    if not points:
        return None
    ordered = sorted(points, key=lambda x: x[0])
    if target_years <= ordered[0][0]:
        return round(ordered[0][1], 2)
    if target_years >= ordered[-1][0]:
        return round(ordered[-1][1], 2)
    for i in range(len(ordered) - 1):
        x0, y0 = ordered[i]
        x1, y1 = ordered[i + 1]
        if x0 <= target_years <= x1:
            if abs(x1 - x0) < 1e-6:
                return round(y0, 2)
            t = (target_years - x0) / (x1 - x0)
            return round(y0 + t * (y1 - y0), 2)
    return round(ordered[-1][1], 2)


def compute_fisher_breakeven(nominal_pct: float | None, real_pct: float | None) -> float | None:
    """Exact Fisher equation for implied breakeven inflation: (1 + r_nom) / (1 + r_real) - 1."""
    if nominal_pct is None or real_pct is None:
        return None
    denom = 1.0 + real_pct / 100.0
    if denom <= 0.05:
        return None
    return round((((1.0 + nominal_pct / 100.0) / denom) - 1.0) * 100.0, 2)


def _parse_tesouro_rows(lines: list[str]) -> tuple[date | None, list[tuple[str, float, float]]]:
    """Return the newest base date and its (bond type, years to maturity, buy rate %) rows."""
    rows: list[tuple[date, str, date, float]] = []
    for line in lines:
        cells = line.strip().split(";")
        try:
            maturity = datetime.strptime(cells[1], "%d/%m/%Y").date()
            base = datetime.strptime(cells[2], "%d/%m/%Y").date()
            rows.append((base, cells[0].strip(), maturity, float(cells[3].replace(",", "."))))
        except (IndexError, ValueError):
            continue  # header or blank rate
    if not rows:
        return None, []
    newest = max(r[0] for r in rows)
    bonds = [
        (kind, (maturity - newest).days / 365.25, rate)
        for base, kind, maturity, rate in rows
        if base == newest and (maturity - newest).days >= 30 and rate > 0
    ]
    return newest, bonds


def _nominal_points(bonds: list[tuple[str, float, float]]) -> list[tuple[float, float]]:
    """Zero-coupon bonds, extended by coupon bonds only beyond the longest of them."""
    zero = [(years, rate) for kind, years, rate in bonds if kind == "Tesouro Prefixado"]
    longest = max((years for years, _ in zero), default=0.0)
    coupon = [(y, r) for kind, y, r in bonds if kind == "Tesouro Prefixado com Juros Semestrais" and y > longest]
    return zero + coupon


@single_flight
def fetch_tesouro_direto_yield_curve(
    cdi_annual: float | None,
    tenors: list[tuple[str, float]],
) -> tuple[dict[str, dict[str, float | None]], str, str | None]:
    """Return (curve by maturity, "live", "cached" or "unavailable", note).

    ``cdi_annual`` anchors the short end; pass None when it did not come from the Central Bank.
    """
    cached = _cache_get("tesouro_curve", 1800.0)
    if cached is not None:
        return cached  # type: ignore[return-value]

    base: date | None = None
    bonds: list[tuple[str, float, float]] = []
    try:
        with http_session(HEADERS, timeout=60.0, follow_redirects=True) as client:  # often slow to answer
            with client.stream("GET", TESOURO_URL) as resp:
                if resp.status_code == 200:
                    base, bonds = _parse_tesouro_rows(list(islice(resp.iter_lines(), TESOURO_HEAD_LINES)))
    except httpx.HTTPError:
        pass

    nominal = _nominal_points(bonds)
    real = [(years, rate) for kind, years, rate in bonds if kind == "Tesouro IPCA+"]
    if base is None or (date.today() - base).days > TESOURO_MAX_AGE_DAYS or len(nominal) < 2:
        previous = _cache_get("tesouro_curve", float("inf"))
        if previous is not None:
            return previous[0], "cached", previous[2]  # type: ignore[index]
        empty = {label: {"nominal": None, "real": None, "breakeven": None} for label, _ in tenors}
        return empty, "unavailable", "Curva do Tesouro Direto indisponível no momento."

    if cdi_annual is not None:
        nominal = [(0.08, cdi_annual), *nominal]
    first_real = min((years for years, _ in real), default=float("inf"))
    curve: dict[str, dict[str, float | None]] = {}
    for label, years in tenors:
        nom = _interpolate_curve(nominal, years)
        # No IPCA+ bond matures that soon: a flat extrapolation would not be a market rate
        rea = _interpolate_curve(real, years) if years >= first_real * 0.8 else None
        curve[label] = {"nominal": nom, "real": rea, "breakeven": compute_fisher_breakeven(nom, rea)}
    result = (curve, "live", f"Taxas de compra do Tesouro Direto em {base:%d/%m/%Y} (Tesouro Transparente).")
    _cache_set("tesouro_curve", result)
    _cache_set("tesouro_curve_date", base)
    return result


def save_tesouro_curve(db: Session) -> None:
    """Keep the curve just read for the next start of the app."""
    curve, base = _cache_get("tesouro_curve", float("inf")), _cache_get("tesouro_curve_date", float("inf"))
    if curve is None or base is None:
        return
    payload = json.dumps([curve[0], curve[2]])  # type: ignore[index]
    saved = db.get(SourceSnapshot, "tesouro_curve")
    if saved is None or (saved.reference_date, saved.payload) != (base, payload):
        db.merge(SourceSnapshot(key="tesouro_curve", reference_date=base, payload=payload))
        db.commit()


def restore_tesouro_curve(db: Session) -> None:
    """After a start, use the saved curve until the site answers. An old one is dropped by the same rule of a new read."""
    if _cache_get("tesouro_curve", float("inf")) is not None:
        return
    saved = db.get(SourceSnapshot, "tesouro_curve")
    if saved is None or (date.today() - saved.reference_date).days > TESOURO_MAX_AGE_DAYS:
        return
    curve, note = json.loads(saved.payload)
    with _CACHE_LOCK:  # as if read a day ago: good to show, due to be read again
        _BR_CACHE["tesouro_curve"] = (time.monotonic() - 86400.0, (curve, "cached", note))


def cached_tesouro_curve() -> tuple[dict[str, dict[str, float | None]], str, str | None] | None:
    """Last curve read, without going to the network."""
    recent = _cache_get("tesouro_curve", 1800.0)
    last = recent or _cache_get("tesouro_curve", float("inf"))
    return (last[0], "live" if recent else "cached", last[2]) if last is not None else None  # type: ignore[index,return-value]


def last_known_nominal_rate(tenor: str) -> float | None:
    """Rate from the last curve read, without going to the network."""
    cached = _cache_get("tesouro_curve", float("inf"))
    return cached[0].get(tenor, {}).get("nominal") if cached is not None else None  # type: ignore[index]


@single_flight
def fetch_bcb_focus_expectations() -> tuple[list[FocusExpectationRow], str]:
    """Fetch official Boletim Focus market expectations via BCB Olinda OData API (keyless)."""
    cached = _cache_get("bcb_focus", 21600.0)
    if cached is not None:
        return cached  # type: ignore[return-value]

    cur_year = date.today().year
    target_years = [cur_year + i for i in range(4)]
    indicators_map = {
        "IPCA": "ipca_pct",
        "Selic": "selic_pct",
        "PIB Total": "pib_pct",
        "Câmbio": "cambio_brl",
    }
    grid: dict[int, dict[str, float | None]] = {
        y: {"ipca_pct": None, "selic_pct": None, "pib_pct": None, "cambio_brl": None}
        for y in target_years
    }
    got_any = False

    try:
        filter_expr = (
            "(Indicador eq 'IPCA' or Indicador eq 'Selic' or Indicador eq 'PIB Total' or Indicador eq 'Câmbio') "
            "and baseCalculo eq 0 "
            f"and DataReferencia ge '{cur_year}' and DataReferencia le '{cur_year + 3}'"
        )
        params = {
            "$filter": filter_expr,
            "$orderby": "Data desc",
            "$top": "200",
            "$format": "json",
        }
        with http_session(HEADERS, timeout=6.0, follow_redirects=True) as client:
            # httpx encodes spaces as "+", which this API rejects as a malformed URI
            resp = client.get(f"{BCB_FOCUS_URL}?{urlencode(params, quote_via=quote)}")
            if resp.status_code == 200:
                rows = resp.json().get("value") or []
                for row in rows:
                    ind = str(row.get("Indicador") or "")
                    field = indicators_map.get(ind)
                    if not field:
                        continue
                    try:
                        yr = int(str(row.get("DataReferencia") or "")[:4])
                        med = float(row.get("Mediana"))
                    except Exception:
                        continue
                    if yr in grid and grid[yr][field] is None:
                        grid[yr][field] = round(med, 2)
                        got_any = True
    except Exception:
        pass

    if got_any:
        out_rows = [
            FocusExpectationRow(
                year=y,
                ipca_pct=grid[y]["ipca_pct"],
                selic_pct=grid[y]["selic_pct"],
                pib_pct=grid[y]["pib_pct"],
                cambio_brl=grid[y]["cambio_brl"],
            )
            for y in target_years
        ]
        result = (out_rows, "live")
        _cache_set("bcb_focus", result)
        return result

    return [], "unavailable"
