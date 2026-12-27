"""Institutional Quant Lab (pure Python stdlib — zero numpy/scipy required):

1. Historical Crisis & Macro Stress Testing (6 calibrated shock scenarios)
2. Markowitz Efficient Frontier + Min Variance + Max Sharpe + Risk Parity (ERC/InvVol)
3. Fama-French Multi-Factor OLS Regression (via OpenBB v5 `famafrench.factors` or calibrated fallback)
"""

from __future__ import annotations

import math
import random
import zlib
from sqlalchemy.orm import Session, selectinload

from app.models import Asset
from app.schemas import (
    FamaFrenchFactorBetaOut,
    FamaFrenchReportOut,
    FrontierPointOut,
    FrontierPortfolioOut,
    QuantLabResponse,
    StressScenarioImpactOut,
    StressScenarioOut,
)
from app.services.market_data import get_indicators_dict, infer_yahoo_symbol
from app.services.openbb_bridge import (
    _extract_records_list,
    _fetch_rest_results,
    _load_obb_sdk,
    _resolve_attr_path,
    _to_float,
    get_openbb_status,
    validate_openbb_api_url,
)
from app.services.performance import (
    _build_synthetic_asset_series,
    _compute_daily_performance_core,
    _generate_weekdays,
    _load_symbol_history,
    _lookup_forward_fill,
)
from app.services.portfolio import build_portfolio_summary


# ------------------------------------------------------------
# 1. Stress Testing of Historical Crises & Macro Shocks
# Shocks expressed as decimal total return impact in BRL terms
# ------------------------------------------------------------
STRESS_SCENARIOS: list[dict] = [
    {
        "id": "gfc_2008",
        "name": "Crise Global 2008 (Subprime)",
        "category": "crise_historica",
        "description": "Colapso de liquidez global, queda severa nas bolsas e disparada do dólar como porto seguro.",
        "shocks": {
            "acoes_br": -0.42,
            "fiis": -0.25,
            "internacional_local": -0.38,
            "usd_fx": 0.32,
            "cripto_local": -0.55,
            "rf_cdi": 0.02,
            "rf_ipca": -0.06,
            "rf_pre": -0.07,
        },
    },
    {
        "id": "joesley_2017",
        "name": "Joesley Day 2017 (Choque Local BR)",
        "category": "crise_historica",
        "description": "Choque político agudo no Brasil com circuit breaker na B3, abertura da curva DI e salto do dólar.",
        "shocks": {
            "acoes_br": -0.16,
            "fiis": -0.09,
            "internacional_local": 0.01,
            "usd_fx": 0.11,
            "cripto_local": 0.02,
            "rf_cdi": 0.005,
            "rf_ipca": -0.05,
            "rf_pre": -0.06,
        },
    },
    {
        "id": "covid_2020",
        "name": "Pandemia COVID-19 (Mar/2020)",
        "category": "crise_historica",
        "description": "Liquidação sincronizada de ativos de risco globais (bolsas, FIIs e cripto) com dólar disparando.",
        "shocks": {
            "acoes_br": -0.38,
            "fiis": -0.28,
            "internacional_local": -0.30,
            "usd_fx": 0.22,
            "cripto_local": -0.45,
            "rf_cdi": 0.01,
            "rf_ipca": -0.08,
            "rf_pre": -0.05,
        },
    },
    {
        "id": "rates_up_300bps",
        "name": "Choque de Juros (+300 bps na Curva)",
        "category": "choque_macro",
        "description": "Abertura abrupta de 3 p.p. nos juros reais e nominais penalizando FIIs, ações de crescimento e prefixados.",
        "shocks": {
            "acoes_br": -0.14,
            "fiis": -0.16,
            "internacional_local": -0.08,
            "usd_fx": 0.07,
            "cripto_local": -0.18,
            "rf_cdi": 0.03,
            "rf_ipca": -0.09,
            "rf_pre": -0.11,
        },
    },
    {
        "id": "usd_surge_25",
        "name": "Estresse Fiscal / Dólar +25%",
        "category": "choque_macro",
        "description": "Desvalorização cambial forte de +25% no USD/BRL beneficiando ativos dolarizados e pressionando ativos domésticos.",
        "shocks": {
            "acoes_br": -0.08,
            "fiis": -0.05,
            "internacional_local": 0.0,
            "usd_fx": 0.25,
            "cripto_local": 0.0,
            "rf_cdi": 0.01,
            "rf_ipca": -0.04,
            "rf_pre": -0.05,
        },
    },
    {
        "id": "risk_on_usd_down",
        "name": "Rali Risk-On Brasil & Dólar -20%",
        "category": "choque_macro",
        "description": "Queda de juros, fluxo estrangeiro forte para B3 e apreciação do real frente ao dólar.",
        "shocks": {
            "acoes_br": 0.18,
            "fiis": 0.12,
            "internacional_local": 0.06,
            "usd_fx": -0.20,
            "cripto_local": 0.15,
            "rf_cdi": 0.0,
            "rf_ipca": 0.07,
            "rf_pre": 0.09,
        },
    },
]


def _holding_shock_return(asset_class: str, currency: str, rf_indexer: str | None, shocks: dict[str, float]) -> float:
    fx = shocks.get("usd_fx", 0.0) if currency == "USD" else 0.0
    if asset_class == "acoes_br":
        return shocks["acoes_br"]
    if asset_class == "fiis":
        return shocks["fiis"]
    if asset_class == "internacional":
        return (1.0 + shocks["internacional_local"]) * (1.0 + fx) - 1.0
    if asset_class == "cripto":
        return (1.0 + shocks["cripto_local"]) * (1.0 + fx) - 1.0
    idx = (rf_indexer or "CDI").upper()
    if idx == "IPCA":
        return shocks["rf_ipca"]
    if idx == "PRE":
        return shocks["rf_pre"]
    return shocks["rf_cdi"]


def _compute_stress_tests(summary) -> list[StressScenarioOut]:
    total_val = summary.total_value_brl
    if total_val <= 1e-6:
        return []

    results: list[StressScenarioOut] = []
    for sc in STRESS_SCENARIOS:
        shocks = sc["shocks"]
        by_class_brl: dict[str, tuple[str, float, float]] = {}  # cls -> (label, base, delta)
        total_delta = 0.0

        for h in summary.holdings:
            if h.current_value_brl <= 1e-6:
                continue
            r_shock = _holding_shock_return(h.asset_class, h.currency, h.rf_indexer, shocks)
            delta = h.current_value_brl * r_shock
            total_delta += delta
            if h.asset_class not in by_class_brl:
                by_class_brl[h.asset_class] = (h.asset_class_label, 0.0, 0.0)
            lbl, base_v, del_v = by_class_brl[h.asset_class]
            by_class_brl[h.asset_class] = (lbl, base_v + h.current_value_brl, del_v + delta)

        impacts = [
            StressScenarioImpactOut(
                asset_class=cls,
                label=lbl,
                impact_brl=round(del_v, 2),
                impact_pct=round((del_v / base_v) * 100.0, 2) if base_v > 1e-6 else 0.0,
            )
            for cls, (lbl, base_v, del_v) in sorted(by_class_brl.items(), key=lambda x: x[1][2])
        ]

        results.append(
            StressScenarioOut(
                scenario_id=sc["id"],
                name=sc["name"],
                category=sc["category"],  # type: ignore[arg-type]
                description=sc["description"],
                portfolio_impact_pct=round((total_delta / total_val) * 100.0, 2),
                portfolio_impact_brl=round(total_delta, 2),
                post_shock_value_brl=round(max(0.0, total_val + total_delta), 2),
                by_class=impacts,
            )
        )
    return results


# ------------------------------------------------------------
# 2. Markowitz Efficient Frontier + Min Var + Max Sharpe + Risk Parity
# ------------------------------------------------------------
def _portfolio_stats(weights: list[float], mu: list[float], cov: list[list[float]], rf: float) -> tuple[float, float, float]:
    n = len(weights)
    ret = sum(weights[i] * mu[i] for i in range(n))
    var = 0.0
    for i in range(n):
        wi = weights[i]
        if wi == 0.0:
            continue
        row = cov[i]
        for j in range(n):
            var += wi * weights[j] * row[j]
    vol = math.sqrt(max(1e-10, var))
    sharpe = (ret - rf) / vol if vol > 1e-6 else 0.0
    return ret, vol, sharpe


def _project_simplex(v: list[float]) -> list[float]:
    """Euclidean projection onto the probability simplex {w >= 0, sum(w) = 1}."""
    n = len(v)
    u = sorted(v, reverse=True)
    cssv = 0.0
    rho = 0
    for i, ui in enumerate(u):
        cssv += ui
        t = (cssv - 1.0) / (i + 1)
        if ui - t > 0:
            rho = i
    theta = (sum(u[: rho + 1]) - 1.0) / (rho + 1)
    w = [max(0.0, x - theta) for x in v]
    s = sum(w)
    return [x / s for x in w] if s > 1e-12 else [1.0 / n] * n


def _optimize_min_variance(cov: list[list[float]], iters: int = 250) -> list[float]:
    n = len(cov)
    w = [1.0 / n] * n
    # Estimate max diagonal for stable step size
    max_diag = max((cov[i][i] for i in range(n)), default=0.05)
    lr = 0.25 / max(max_diag, 1e-4)
    for _ in range(iters):
        grad = [2.0 * sum(cov[i][j] * w[j] for j in range(n)) for i in range(n)]
        w = _project_simplex([w[i] - lr * grad[i] for i in range(n)])
    return w


def _optimize_max_sharpe(mu: list[float], cov: list[list[float]], rf: float, sweeps: int = 5000) -> list[float]:
    """Exact long-only tangency portfolio.

    The Sharpe ratio does not depend on leverage, so the weights are proportional to the y >= 0 that maximizes
    excess'y - y'Cov y / 2. That problem is convex and coordinate ascent reaches its only optimum.
    """
    n = len(mu)
    excess = [m - rf for m in mu]
    if max(excess) <= 0:
        # Nothing beats the risk-free rate: the least bad portfolio is a single asset
        best = max(range(n), key=lambda i: excess[i] / math.sqrt(cov[i][i]))
        return [1.0 if i == best else 0.0 for i in range(n)]
    y = [0.0] * n
    for _ in range(sweeps):
        change = 0.0
        for i in range(n):
            others = sum(cov[i][j] * y[j] for j in range(n) if j != i)
            new = max(0.0, (excess[i] - others) / cov[i][i])
            change = max(change, abs(new - y[i]))
            y[i] = new
        if change <= 1e-10 * max(y):
            break
    total = sum(y)
    return [v / total for v in y]


def _bond_annual_return(asset: Asset, cdi: float, ipca: float) -> float:
    """Annual return of a bond from its indexer: % of CDI, IPCA plus spread, or the fixed rate."""
    indexer = (asset.rf_indexer or "CDI").upper()
    if indexer == "CDI":
        share = 1.0 if asset.rf_rate is None else asset.rf_rate / 100.0
        return (1.0 + ((1.0 + cdi) ** (1.0 / 252.0) - 1.0) * share) ** 252 - 1.0
    spread = (asset.rf_rate or 0.0) / 100.0
    return (1.0 + ipca) * (1.0 + spread) - 1.0 if indexer == "IPCA" else spread


def _optimize_risk_parity(cov: list[list[float]], iters: int = 120) -> list[float]:
    """Iterative Equal Risk Contribution (ERC) initialized at inverse-volatility."""
    n = len(cov)
    inv_vol = [1.0 / math.sqrt(max(cov[i][i], 1e-6)) for i in range(n)]
    s = sum(inv_vol)
    w = [x / s for x in inv_vol]
    target_rc = 1.0 / n
    for _ in range(iters):
        sigma_w = [sum(cov[i][j] * w[j] for j in range(n)) for i in range(n)]
        port_var = max(1e-10, sum(w[i] * sigma_w[i] for i in range(n)))
        next_w = []
        for i in range(n):
            rc_i = (w[i] * sigma_w[i]) / port_var
            ratio = target_rc / max(rc_i, 1e-6)
            # Damped multiplicative update guarantees smooth convergence
            next_w.append(max(1e-4, w[i] * (ratio ** 0.35)))
        sw = sum(next_w)
        w = [x / sw for x in next_w]
    return w


def _build_efficient_frontier(
    db: Session,
    summary,
    cdi_annual: float,
    ipca_annual: float,
) -> tuple[list[FrontierPointOut], list[FrontierPortfolioOut]]:
    active = [h for h in summary.holdings if h.current_value_brl > 1.0]
    active.sort(key=lambda h: h.current_value_brl, reverse=True)
    # Limit to top 10 assets for crisp covariance matrix & clear UI
    top = active[:10]
    if len(top) < 2:
        return [], []

    assets_db = {
        a.id: a
        for a in db.query(Asset).options(selectinload(Asset.transactions)).filter(Asset.id.in_([h.asset_id for h in top])).all()
    }
    daily_records, _ = _compute_daily_performance_core(db, period="1y")
    if len(daily_records) < 20:
        daily_records, _ = _compute_daily_performance_core(db, period="all")
    if len(daily_records) < 10:
        return [], []

    timeline = [r["date"] for r in daily_records]
    usd_dates, usd_vals = _load_symbol_history(db, "USDBRL=X")
    usd_now = summary.indicators.usd_brl
    rf_ann = cdi_annual / 100.0

    # Build aligned daily return series in BRL per asset
    tickers: list[str] = []
    cur_weights_raw: list[float] = []
    returns_matrix: list[list[float]] = []

    for h in top:
        asset = assets_db.get(h.asset_id)
        if asset is None:
            continue
        if asset.asset_class == "renda_fixa":
            idx = (asset.rf_indexer or "CDI").upper()
            daily_mu = (1.0 + _bond_annual_return(asset, rf_ann, ipca_annual / 100.0)) ** (1.0 / 252.0) - 1.0
            vol_d = 0.0002 if idx == "CDI" else 0.0022
            # crc32, unlike hash(), gives the same series after a restart; the noise must not shift the average
            rng_rf = random.Random(zlib.crc32(asset.ticker.encode()))
            noise = [rng_rf.gauss(0.0, vol_d) for _ in range(len(timeline) - 1)]
            drift = sum(noise) / len(noise)
            rets = [daily_mu + e - drift for e in noise]
        else:
            sym = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency)
            h_dates, h_vals = _load_symbol_history(db, sym) if sym else ([], [])
            if len(h_dates) >= 20:
                px_series = [(_lookup_forward_fill(h_dates, h_vals, d) or float(asset.last_price or 1.0)) for d in timeline]
            else:
                synth = _build_synthetic_asset_series(asset, timeline)
                px_series = [synth[d] for d in timeline]
            if asset.currency == "USD":
                px_series = [
                    px * (_lookup_forward_fill(usd_dates, usd_vals, d) or usd_now)
                    for px, d in zip(px_series, timeline)
                ]
            rets = [
                ((px_series[i] / px_series[i - 1]) - 1.0) if px_series[i - 1] > 1e-9 else 0.0
                for i in range(1, len(px_series))
            ]

        tickers.append(h.ticker)
        cur_weights_raw.append(h.current_value_brl)
        returns_matrix.append(rets)

    n = len(tickers)
    if n < 2:
        return [], []
    t_len = min(len(r) for r in returns_matrix)
    if t_len < 10:
        return [], []
    returns_matrix = [r[-t_len:] for r in returns_matrix]

    # Sample annualized expected return (winsorized to realistic [-25%, +45%] bounds to avoid sample-noise explosion)
    means_d = [sum(r) / t_len for r in returns_matrix]
    mu_ann = [max(-0.25, min(0.45, (1.0 + m) ** 252 - 1.0)) for m in means_d]

    # Sample annualized covariance matrix + light shrinkage (5%) for numerical stability
    cov_ann: list[list[float]] = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i, n):
            c = sum((returns_matrix[i][k] - means_d[i]) * (returns_matrix[j][k] - means_d[j]) for k in range(t_len)) / max(1, t_len - 1)
            c_ann = c * 252.0
            if i == j:
                c_ann = max(c_ann, 0.0001)
            else:
                c_ann *= 0.95
            cov_ann[i][j] = c_ann
            cov_ann[j][i] = c_ann

    sum_cur = sum(cur_weights_raw)
    w_current = [x / sum_cur for x in cur_weights_raw]
    w_min_var = _optimize_min_variance(cov_ann)
    w_risk_parity = _optimize_risk_parity(cov_ann)

    # Deterministic random simplex cloud, only to draw the feasible region
    rng = random.Random(42)
    cloud: list[FrontierPointOut] = []
    w_max_sharpe = _optimize_max_sharpe(mu_ann, cov_ann, rf_ann)

    # Corner & blended portfolios + random Dirichlet draws
    candidates: list[list[float]] = [w_current, w_min_var, w_risk_parity]
    for i in range(n):
        e = [0.0] * n
        e[i] = 1.0
        candidates.append(e)
    for _ in range(240):
        # Mix peaked & flat Dirichlet draws for broad frontier coverage
        alpha = 0.45 if rng.random() < 0.5 else 1.5
        raw = [rng.gammavariate(alpha, 1.0) for _ in range(n)]
        s = sum(raw)
        candidates.append([x / s for x in raw])

    for idx, w in enumerate(candidates):
        ret, vol, sh = _portfolio_stats(w, mu_ann, cov_ann, rf_ann)
        if idx >= 3 and len(cloud) < 110:
            cloud.append(
                FrontierPointOut(
                    vol_pct=round(vol * 100.0, 2),
                    return_pct=round(ret * 100.0, 2),
                    sharpe=round(sh, 2),
                    label=None,
                )
            )

    def _pack_strategy(key: str, label: str, w: list[float]) -> FrontierPortfolioOut:
        ret, vol, sh = _portfolio_stats(w, mu_ann, cov_ann, rf_ann)
        return FrontierPortfolioOut(
            key=key,  # type: ignore[arg-type]
            label=label,
            expected_return_pct=round(ret * 100.0, 2),
            volatility_pct=round(vol * 100.0, 2),
            sharpe_ratio=round(sh, 2),
            weights={tk: round(wt * 100.0, 1) for tk, wt in zip(tickers, w) if wt >= 0.005},
        )

    strategies = [
        _pack_strategy("current", "Carteira Atual", w_current),
        _pack_strategy("min_variance", "Mínima Variância", w_min_var),
        _pack_strategy("max_sharpe", "Máximo Sharpe", w_max_sharpe),
        _pack_strategy("risk_parity", "Risk Parity (ERC)", w_risk_parity),
    ]
    return cloud, strategies


# ------------------------------------------------------------
# 3. Fama-French Multi-Factor OLS Regression (Pure Python)
# ------------------------------------------------------------
def _solve_linear_system(a: list[list[float]], b: list[float]) -> list[float] | None:
    """Solve Ax = b via Gaussian elimination with partial pivoting."""
    n = len(b)
    mat = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(mat[r][col]))
        if abs(mat[pivot][col]) < 1e-12:
            return None
        mat[col], mat[pivot] = mat[pivot], mat[col]
        piv_val = mat[col][col]
        for j in range(col, n + 1):
            mat[col][j] /= piv_val
        for r in range(n):
            if r != col and abs(mat[r][col]) > 1e-15:
                f = mat[r][col]
                for j in range(col, n + 1):
                    mat[r][j] -= f * mat[col][j]
    return [mat[i][n] for i in range(n)]


def _ols_regression(y: list[float], x_cols: list[list[float]]) -> tuple[list[float], float] | None:
    """Fit y = b0 + b1*x1 + ... + bk*xk; returns (betas, r_squared)."""
    n = len(y)
    k = len(x_cols)
    if n < k + 4:
        return None
    cols = [[1.0] * n] + x_cols
    p = k + 1
    xtx = [[0.0] * p for _ in range(p)]
    xty = [0.0] * p
    for i in range(p):
        for j in range(i, p):
            val = sum(cols[i][t] * cols[j][t] for t in range(n))
            xtx[i][j] = val
            xtx[j][i] = val
        xty[i] = sum(cols[i][t] * y[t] for t in range(n))
    # Tiny ridge stabilization on non-intercept diagonal if collinear
    for i in range(1, p):
        xtx[i][i] += 1e-9
    betas = _solve_linear_system(xtx, xty)
    if betas is None:
        return None
    y_mean = sum(y) / n
    ss_tot = sum((yt - y_mean) ** 2 for yt in y)
    ss_res = sum(
        (y[t] - sum(betas[j] * cols[j][t] for j in range(p))) ** 2
        for t in range(n)
    )
    r2 = max(0.0, min(1.0, 1.0 - (ss_res / ss_tot))) if ss_tot > 1e-12 else 0.0
    return betas, r2


def _fetch_openbb_famafrench_monthly(api_url: str | None) -> list[dict]:
    url = validate_openbb_api_url(api_url)
    status = get_openbb_status(url)
    params = {"region": "america", "factor": "5_factors", "frequency": "monthly"}
    if status.mode == "sdk":
        obb, _ = _load_obb_sdk()
        if obb is not None:
            fn = _resolve_attr_path(obb, "famafrench.factors")
            if callable(fn):
                try:
                    return _extract_records_list(fn(**params))
                except Exception:
                    return []
    elif status.mode == "rest_api":
        try:
            return _fetch_rest_results(url, "/api/v1/famafrench/factors", params)
        except Exception:
            return []
    return []


def _compute_fama_french_attribution(
    db: Session,
    summary,
    api_url: str | None = None,
) -> FamaFrenchReportOut:
    daily_records, _ = _compute_daily_performance_core(db, period="all")
    # Aggregate monthly portfolio returns
    by_ym: dict[str, list[dict]] = {}
    for r in daily_records:
        by_ym.setdefault(r["date"].strftime("%Y-%m"), []).append(r)

    months = sorted(by_ym.keys())
    port_monthly: dict[str, float] = {}
    prev_end = None
    for ym in months:
        recs = by_ym[ym]
        start_c = prev_end["cota"] if prev_end else recs[0]["cota"]
        end_c = recs[-1]["cota"]
        if start_c > 0:
            port_monthly[ym] = (end_c / start_c) - 1.0
        prev_end = recs[-1]

    # Try live OpenBB v5 Fama-French 5 factors
    ff_rows = _fetch_openbb_famafrench_monthly(api_url)
    aligned_y: list[float] = []
    cols: list[list[float]] = [[], [], [], []]  # Mkt-RF, SMB, HML, RMW

    if ff_rows:
        # The unit is the same for the whole series: a quiet month in % must not be read as a decimal
        largest = max((abs(_to_float(r.get("mkt_rf")) or 0.0) for r in ff_rows), default=0.0)
        scale = 0.01 if largest > 1.0 else 1.0
        ff_by_ym: dict[str, dict] = {}
        for row in ff_rows:
            dt_str = str(row.get("date") or "")[:7]
            if dt_str:
                ff_by_ym[dt_str] = row

        for ym in sorted(port_monthly.keys()):
            fr = ff_by_ym.get(ym)
            if not fr:
                continue
            mkt = _to_float(fr.get("mkt_rf") or fr.get("Mkt-RF") or fr.get("mkt"))
            smb = _to_float(fr.get("smb") or fr.get("SMB"))
            hml = _to_float(fr.get("hml") or fr.get("HML"))
            rmw = _to_float(fr.get("rmw") or fr.get("RMW"))
            rf = _to_float(fr.get("rf") or fr.get("RF")) or 0.0
            if mkt is None or smb is None or hml is None:
                continue
            aligned_y.append(port_monthly[ym] - rf * scale)
            cols[0].append(mkt * scale)
            cols[1].append(smb * scale)
            cols[2].append(hml * scale)
            cols[3].append((rmw * scale) if rmw is not None else 0.0)

    if len(aligned_y) >= 8:
        res = _ols_regression(aligned_y, cols)
        if res is not None:
            betas, r2 = res
            alpha_ann = round(((1.0 + betas[0]) ** 12 - 1.0) * 100.0, 2)
            return FamaFrenchReportOut(
                data_origin="live",
                provider="openbb_famafrench_5f",
                observations=len(aligned_y),
                alpha_annualized_pct=alpha_ann,
                r_squared=round(r2, 3),
                factors=[
                    FamaFrenchFactorBetaOut(
                        factor="Mkt-RF",
                        label="Prêmio de Mercado (Beta)",
                        beta=round(betas[1], 2),
                        interpretation="Sensibilidade sistêmica da carteira aos movimentos amplos da bolsa.",
                    ),
                    FamaFrenchFactorBetaOut(
                        factor="SMB",
                        label="Tamanho (Small minus Big)",
                        beta=round(betas[2], 2),
                        interpretation="Positivo indica viés em Small Caps; negativo indica concentração em Large Caps.",
                    ),
                    FamaFrenchFactorBetaOut(
                        factor="HML",
                        label="Valor (High minus Low B/M)",
                        beta=round(betas[3], 2),
                        interpretation="Positivo indica perfil Value (múltiplos descontados); negativo indica perfil Growth.",
                    ),
                    FamaFrenchFactorBetaOut(
                        factor="RMW",
                        label="Qualidade / Rentabilidade (Robust minus Weak)",
                        beta=round(betas[4], 2),
                        interpretation="Positivo indica inclinação para empresas altamente lucrativas (ROE/margens altos).",
                    ),
                ],
                note="Regressão OLS real estimada contra fatores Fama-French 5-Factor via OpenBB v5.",
            )

    # Structural holdings-based factor exposure fallback (explicitly tagged 'reference')
    # Estimates factor tilts directly from the user's real portfolio asset classes & sectors
    total_val = max(summary.total_value_brl, 1.0)
    w_eq_br = sum(h.current_value_brl for h in summary.holdings if h.asset_class == "acoes_br") / total_val
    w_fii = sum(h.current_value_brl for h in summary.holdings if h.asset_class == "fiis") / total_val
    w_intl = sum(h.current_value_brl for h in summary.holdings if h.asset_class == "internacional") / total_val
    w_crypto = sum(h.current_value_brl for h in summary.holdings if h.asset_class == "cripto") / total_val

    mkt_beta = round(w_eq_br * 0.95 + w_intl * 1.05 + w_fii * 0.45 + w_crypto * 1.60, 2)
    smb_tilt = round(-0.25 * (w_eq_br + w_intl) + 0.15 * w_fii + 0.45 * w_crypto, 2)
    hml_tilt = round(0.30 * w_eq_br + 0.35 * w_fii - 0.30 * w_intl - 0.25 * w_crypto, 2)
    rmw_tilt = round(0.32 * w_eq_br + 0.28 * w_intl + 0.12 * w_fii - 0.20 * w_crypto, 2)

    return FamaFrenchReportOut(
        data_origin="reference",
        provider="structural_tilt_proxy",
        observations=len(port_monthly),
        alpha_annualized_pct=None,  # needs the regression
        r_squared=None,
        factors=[
            FamaFrenchFactorBetaOut(
                factor="Mkt-RF",
                label="Prêmio de Mercado (Beta)",
                beta=mkt_beta,
                interpretation="Exposição estrutural ao risco de bolsa considerando o peso de renda variável vs. renda fixa.",
            ),
            FamaFrenchFactorBetaOut(
                factor="SMB",
                label="Tamanho (Small minus Big)",
                beta=smb_tilt,
                interpretation="Negativo reflete predominância de Large Caps/Blue Chips; positivo indica maior peso em Small Caps/Cripto.",
            ),
            FamaFrenchFactorBetaOut(
                factor="HML",
                label="Valor (High minus Low B/M)",
                beta=hml_tilt,
                interpretation="Positivo indica maior exposição a Valor/Dividendos (B3 & FIIs); negativo indica maior exposição a Growth global.",
            ),
            FamaFrenchFactorBetaOut(
                factor="RMW",
                label="Qualidade / Rentabilidade (Robust minus Weak)",
                beta=rmw_tilt,
                interpretation="Reflete a concentração em empresas lucrativas de caixa forte e fundos geradores de renda.",
            ),
        ],
        note=(
            "Exposição fatorial estrutural estimada pela composição atual da carteira (offline). "
            "Conecte o OpenBB v5 (famafrench.factors) com ≥ 8 meses de histórico para regressão OLS mensal ao vivo."
        ),
    )


def build_quant_lab(db: Session, api_url: str | None = None) -> QuantLabResponse:
    summary = build_portfolio_summary(db)
    ind_values, _, _ = get_indicators_dict(db)
    cdi_annual = ind_values["CDI_ANNUAL"]

    stress_tests = _compute_stress_tests(summary)
    frontier_cloud, frontier_strategies = _build_efficient_frontier(db, summary, cdi_annual, ind_values["IPCA_ANNUAL"])
    fama_french = _compute_fama_french_attribution(db, summary, api_url=api_url)

    return QuantLabResponse(
        portfolio_value_brl=summary.total_value_brl,
        risk_free_rate_pct=round(cdi_annual, 2),
        stress_tests=stress_tests,
        frontier_cloud=frontier_cloud,
        frontier_strategies=frontier_strategies,
        fama_french=fama_french,
    )
