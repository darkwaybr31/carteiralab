"""Official Brazilian public financial data feeds (keyless, zero-cost):

1. Tesouro Direto JSON (B3 / Tesouro Nacional):
   Real sovereign nominal (Prefixado) and real (IPCA+) yield curves + Fisher implied inflation (breakeven).
2. Banco Central do Brasil — Olinda OData API:
   Live Boletim Focus consensus expectations (IPCA, Selic, PIB Total, Câmbio) for the next 4 years.
"""

from datetime import date, datetime
import threading
import time
import httpx

from app.schemas import FocusExpectationRow
from app.services.market_data import HEADERS

TESOURO_URL = (
    "https://www.tesourodireto.com.br/json/br/com/b3/tesourodireto/service/api/treasurybondsinfo.json"
)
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


def fetch_tesouro_direto_yield_curve(
    cdi_annual: float,
    ipca_annual: float,
    tenors: list[tuple[str, float]],
) -> tuple[dict[str, dict[str, float | None]], str, str | None]:
    """Fetch real Brazilian Sovereign Yield Curve from Tesouro Direto official JSON.

    Returns:
        (curve_by_maturity, origin ['live' | 'synthetic'], note)
    """
    cached = _cache_get("tesouro_curve", 1800.0)
    if cached is not None:
        return cached  # type: ignore[return-value]

    today = date.today()
    nominal_pts: list[tuple[float, float]] = [(0.08, cdi_annual)]  # anchor overnight/1M to live CDI
    real_pts: list[tuple[float, float]] = []

    try:
        with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=6.0) as client:
            resp = client.get(TESOURO_URL)
            if resp.status_code == 200:
                payload = resp.json()
                bonds = (
                    payload.get("response", {}).get("TrsrBdTradgList")
                    or payload.get("response", {}).get("TrsrBonds")
                    or []
                )
                for item in bonds:
                    bd = item.get("TrsrBd") if isinstance(item, dict) and "TrsrBd" in item else item
                    if not isinstance(bd, dict):
                        continue
                    name = str(bd.get("nm") or "").upper()
                    mat_raw = str(bd.get("mtrtyDt") or "")[:10]
                    # Prefer buy (investimento) yield; fall back to sell (resgate) yield
                    rate = bd.get("anulInvstmtRate") or bd.get("anulRedRate")
                    if not mat_raw or not rate:
                        continue
                    try:
                        rate_f = float(rate)
                        mat_d = datetime.strptime(mat_raw, "%Y-%m-%d").date()
                    except Exception:
                        continue
                    if rate_f <= 0.1 or mat_d <= today:
                        continue
                    years_to_mat = max(0.15, (mat_d - today).days / 365.25)
                    if "PREFIXADO" in name:
                        nominal_pts.append((years_to_mat, rate_f))
                    elif "IPCA" in name and "RENDA+" not in name and "EDUCA+" not in name:
                        real_pts.append((years_to_mat, rate_f))
    except Exception:
        pass

    # Need at least 2 real Tesouro Prefixado vertices (beyond CDI anchor) to consider live
    if len(nominal_pts) >= 3:
        out: dict[str, dict[str, float | None]] = {}
        for label, yrs in tenors:
            nom = _interpolate_curve(nominal_pts, yrs)
            real = _interpolate_curve(real_pts, yrs) if len(real_pts) >= 2 else None
            be = compute_fisher_breakeven(nom, real)
            out[label] = {
                "nominal": nom if nom is not None else round(cdi_annual, 2),
                "real": real,
                "breakeven": be,
            }
        result = (
            out,
            "live",
            f"Curva soberana BR obtida ao vivo do Tesouro Direto ({len(nominal_pts) - 1} vértices Prefixado e {len(real_pts)} vértices IPCA+).",
        )
        _cache_set("tesouro_curve", result)
        return result

    # Transparent synthetic fallback anchored to CDI/IPCA when offline
    br_real_anchor = round((((1.0 + cdi_annual / 100.0) / (1.0 + ipca_annual / 100.0)) - 1.0) * 100.0, 2)
    spread_map = {
        "3M": (0.15, -0.30),
        "6M": (0.35, -0.15),
        "1A": (0.65, 0.05),
        "2A": (0.95, 0.25),
        "3A": (1.10, 0.35),
        "5A": (1.22, 0.48),
        "10A": (1.38, 0.62),
    }
    fallback_out: dict[str, dict[str, float | None]] = {}
    for label, _ in tenors:
        nom_sp, real_sp = spread_map.get(label, (0.8, 0.2))
        nom = round(cdi_annual + nom_sp, 2)
        real = round(max(1.5, br_real_anchor + real_sp), 2)
        fallback_out[label] = {
            "nominal": nom,
            "real": real,
            "breakeven": compute_fisher_breakeven(nom, real),
        }
    return (
        fallback_out,
        "synthetic",
        "Tesouro Direto indisponível offline; curva BR estimada a partir do CDI/IPCA local.",
    )


def fetch_bcb_focus_expectations(
    cdi_annual: float,
    ipca_annual: float,
    usd_brl: float,
) -> tuple[list[FocusExpectationRow], str]:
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
            "$top": "120",
            "$format": "json",
        }
        with httpx.Client(headers=HEADERS, follow_redirects=True, timeout=6.0) as client:
            resp = client.get(BCB_FOCUS_URL, params=params)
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

    # Reference fallback anchored to current BCB SGS indicators when Olinda is offline
    fallback_rows = [
        FocusExpectationRow(
            year=cur_year + i,
            ipca_pct=round(max(3.5, ipca_annual - i * 0.35), 2),
            selic_pct=round(max(9.0, cdi_annual - i * 1.25), 2),
            pib_pct=round(2.1 - i * 0.05, 2),
            cambio_brl=round(usd_brl + i * 0.12, 2),
        )
        for i in range(4)
    ]
    return fallback_rows, "reference"
