from datetime import date
import math
from sqlalchemy.orm import Session, selectinload

from app.models import ASSET_CLASSES, Asset
from app.schemas import (
    AssetRiskItem,
    CorrelationMatrix,
    CorrelationPair,
    DrawdownPoint,
    ExposureSlice,
    RiskAlert,
    RiskAnalysisResponse,
    RiskMetrics,
)
from app.services.market_data import get_indicators_dict, infer_yahoo_symbol
from app.services.performance import (
    _build_synthetic_asset_series,
    _compute_daily_performance_core,
    _deterministic_wave,
    _generate_weekdays,
    _load_symbol_history,
    _lookup_forward_fill,
)
from app.services.portfolio import build_portfolio_summary


SECTOR_PALETTE = [
    "#2563eb",
    "#0891b2",
    "#10b981",
    "#8b5cf6",
    "#f59e0b",
    "#ec4899",
    "#6366f1",
    "#14b8a6",
    "#f97316",
    "#64748b",
]

RISK_FACTOR_META = {
    "Bolsa Brasil (Ações)": "#2563eb",
    "Imobiliário (FIIs)": "#0891b2",
    "Pós-Fixado (CDI/Selic)": "#10b981",
    "Inflação (IPCA+)": "#059669",
    "Juros Prefixados": "#34d399",
    "Dólar / Bolsa Global": "#8b5cf6",
    "Criptoativos": "#f59e0b",
}


def _mean(xs: list[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _std(xs: list[float]) -> float:
    n = len(xs)
    if n < 2:
        return 0.0
    m = _mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1))


def _pearson(xs: list[float], ys: list[float]) -> float:
    n = min(len(xs), len(ys))
    if n < 3:
        return 0.0
    x = xs[:n]
    y = ys[:n]
    mx = _mean(x)
    my = _mean(y)
    num = sum((a - mx) * (b - my) for a, b in zip(x, y))
    dx = math.sqrt(sum((a - mx) ** 2 for a in x))
    dy = math.sqrt(sum((b - my) ** 2 for b in y))
    if dx < 1e-12 or dy < 1e-12:
        return 0.0
    return max(-1.0, min(1.0, num / (dx * dy)))


def _beta(asset_rets: list[float], bench_rets: list[float]) -> float:
    n = min(len(asset_rets), len(bench_rets))
    if n < 5:
        return 0.0
    x = asset_rets[:n]
    y = bench_rets[:n]
    mx = _mean(x)
    my = _mean(y)
    var_y = sum((b - my) ** 2 for b in y) / (n - 1)
    if var_y < 1e-12:
        return 0.0
    cov = sum((a - mx) * (b - my) for a, b in zip(x, y)) / (n - 1)
    return cov / var_y


def _max_drawdown_from_prices(prices: list[float]) -> float:
    if len(prices) < 2:
        return 0.0
    peak = prices[0]
    mdd = 0.0
    for p in prices:
        if p > peak:
            peak = p
        if peak > 0:
            dd = ((p / peak) - 1.0) * 100.0
            if dd < mdd:
                mdd = dd
    return mdd


def _classify_risk_factor(asset_class: str, rf_indexer: str | None) -> str:
    if asset_class == "acoes_br":
        return "Bolsa Brasil (Ações)"
    if asset_class == "fiis":
        return "Imobiliário (FIIs)"
    if asset_class == "internacional":
        return "Dólar / Bolsa Global"
    if asset_class == "cripto":
        return "Criptoativos"
    idx = (rf_indexer or "CDI").upper()
    if idx == "IPCA":
        return "Inflação (IPCA+)"
    if idx == "PRE":
        return "Juros Prefixados"
    return "Pós-Fixado (CDI/Selic)"


def build_risk_analysis(db: Session, period: str = "all") -> RiskAnalysisResponse:
    summary = build_portfolio_summary(db)
    # Use FULL unstrided daily records (stride=1) so VaR, Drawdown, Vol, Sharpe & Sortino are exact
    daily_records, data_mode = _compute_daily_performance_core(db, period=period)
    ind_values, _, _ = get_indicators_dict(db)
    usd_brl_now = ind_values["USD_BRL"]
    cdi_annual = ind_values["CDI_ANNUAL"]
    ipca_annual = ind_values["IPCA_ANNUAL"]

    # 1. Portfolio-level daily returns & Drawdown series from unstrided daily records
    port_rets: list[float] = []
    ibov_rets: list[float] = []
    full_drawdowns: list[DrawdownPoint] = []

    peak_port = 1.0
    peak_port_date: str | None = daily_records[0]["date"].isoformat() if daily_records else None
    peak_ibov = 1.0
    max_dd = 0.0
    max_dd_peak_date: str | None = None
    max_dd_trough_date: str | None = None

    prev_p_factor: float | None = None
    prev_i_factor: float | None = None
    base_cota = daily_records[0]["cota"] if daily_records and daily_records[0]["cota"] > 0 else 100.0
    base_ibov = daily_records[0]["ibov"] if daily_records and daily_records[0]["ibov"] > 0 else 100.0

    for rec in daily_records:
        d_iso = rec["date"].isoformat()
        p_factor = rec["cota"] / base_cota
        i_factor = rec["ibov"] / base_ibov

        if prev_p_factor is not None and prev_p_factor > 1e-9:
            port_rets.append((p_factor / prev_p_factor) - 1.0)
        if prev_i_factor is not None and prev_i_factor > 1e-9:
            ibov_rets.append((i_factor / prev_i_factor) - 1.0)

        if p_factor >= peak_port:
            peak_port = p_factor
            peak_port_date = d_iso
        if i_factor >= peak_ibov:
            peak_ibov = i_factor

        dd_p = ((p_factor / peak_port) - 1.0) * 100.0 if peak_port > 0 else 0.0
        dd_i = ((i_factor / peak_ibov) - 1.0) * 100.0 if peak_ibov > 0 else 0.0

        if dd_p < max_dd:
            max_dd = dd_p
            max_dd_peak_date = peak_port_date
            max_dd_trough_date = d_iso

        full_drawdowns.append(
            DrawdownPoint(
                date=d_iso,
                drawdown_pct=round(dd_p, 2),
                ibov_drawdown_pct=round(dd_i, 2),
            )
        )
        prev_p_factor = p_factor
        prev_i_factor = i_factor

    # Downsample ONLY the visual drawdown chart points when > 320 days (never the risk stats!)
    dd_stride = 2 if len(full_drawdowns) > 320 else 1
    drawdown_series = [
        pt
        for i, pt in enumerate(full_drawdowns)
        if i == 0 or i == len(full_drawdowns) - 1 or (i % dd_stride == 0)
    ]

    if len(daily_records) >= 2:
        d0 = daily_records[0]["date"]
        d1 = daily_records[-1]["date"]
        span_years = max(1.0 / 252.0, (d1 - d0).days / 365.25)
        periods_per_year = 252.0
        end_factor = daily_records[-1]["cota"] / base_cota
        ann_return = ((end_factor ** (1.0 / span_years)) - 1.0) * 100.0 if end_factor > 0 else 0.0
    else:
        periods_per_year = 252.0
        ann_return = 0.0

    daily_vol = _std(port_rets)
    ann_vol = daily_vol * math.sqrt(periods_per_year) * 100.0

    # Downside deviation for Sortino using consistent MAR = daily CDI rate (matches numerator)
    rf_daily = (1.0 + cdi_annual / 100.0) ** (1.0 / 252.0) - 1.0
    neg_sq = [min(0.0, r - rf_daily) ** 2 for r in port_rets]
    downside_dev_ann = (
        math.sqrt(sum(neg_sq) / len(neg_sq)) * math.sqrt(periods_per_year) * 100.0
        if neg_sq
        else 0.0
    )

    sharpe = (ann_return - cdi_annual) / ann_vol if ann_vol > 1e-6 else 0.0
    sortino = (ann_return - cdi_annual) / downside_dev_ann if downside_dev_ann > 1e-6 else 0.0
    beta_port = _beta(port_rets, ibov_rets)

    # Historical 95% daily VaR (5th percentile 1-day return loss)
    if port_rets:
        sorted_rets = sorted(port_rets)
        var_idx = max(0, int(0.05 * len(sorted_rets)))
        var_pct = min(0.0, sorted_rets[var_idx] * 100.0)
    else:
        var_pct = 0.0
    var_brl = abs(var_pct / 100.0) * summary.total_value_brl

    # 2. Concentration metrics (HHI & Effective N)
    active_holdings = [h for h in summary.holdings if h.current_value_brl > 0]
    weights = [h.current_weight_pct / 100.0 for h in active_holdings]
    hhi = sum(w ** 2 for w in weights)
    effective_n = (1.0 / hhi) if hhi > 1e-9 else 0.0
    top3_pct = sum(sorted([h.current_weight_pct for h in active_holdings], reverse=True)[:3])

    # 3. Exposure by Sector & Risk Factor
    sector_acc: dict[str, dict] = {}
    factor_acc: dict[str, dict] = {}
    for h in active_holdings:
        sec = h.sector or "Geral"
        sector_acc.setdefault(sec, {"val": 0.0, "count": 0})
        sector_acc[sec]["val"] += h.current_value_brl
        sector_acc[sec]["count"] += 1

        rf_label = _classify_risk_factor(h.asset_class, h.rf_indexer)
        factor_acc.setdefault(rf_label, {"val": 0.0, "count": 0})
        factor_acc[rf_label]["val"] += h.current_value_brl
        factor_acc[rf_label]["count"] += 1

    total_val = summary.total_value_brl or 1.0
    by_sector = [
        ExposureSlice(
            name=name,
            value_brl=round(info["val"], 2),
            weight_pct=round(info["val"] / total_val * 100.0, 2),
            asset_count=info["count"],
            color=SECTOR_PALETTE[idx % len(SECTOR_PALETTE)],
        )
        for idx, (name, info) in enumerate(
            sorted(sector_acc.items(), key=lambda kv: kv[1]["val"], reverse=True)
        )
    ]

    by_risk_factor = [
        ExposureSlice(
            name=name,
            value_brl=round(info["val"], 2),
            weight_pct=round(info["val"] / total_val * 100.0, 2),
            asset_count=info["count"],
            color=RISK_FACTOR_META.get(name, "#64748b"),
        )
        for name, info in sorted(factor_acc.items(), key=lambda kv: kv[1]["val"], reverse=True)
    ]

    # 4. Individual Asset Risk & Pairwise Correlation Matrix (BRL returns)
    assets_db = (
        db.query(Asset)
        .options(selectinload(Asset.transactions))
        .all()
    )
    asset_db_map = {a.id: a for a in assets_db}

    # Build aligned weekday timeline for correlation directly from unstrided daily_records
    if daily_records:
        corr_timeline = _generate_weekdays(daily_records[0]["date"], daily_records[-1]["date"])
    else:
        corr_timeline = []

    usd_dates, usd_vals = _load_symbol_history(db, "USDBRL=X")
    ibov_dates, ibov_vals = _load_symbol_history(db, "^BVSP")

    usd_curve: dict[date, float] = {}
    ibov_curve: list[float] = []
    for step, d in enumerate(corr_timeline):
        if usd_dates:
            usd_curve[d] = _lookup_forward_fill(usd_dates, usd_vals, d) or usd_brl_now
        else:
            usd_curve[d] = usd_brl_now * (1.0 + _deterministic_wave("USDBRL", step, 0.018))

        if ibov_dates:
            ibov_curve.append(_lookup_forward_fill(ibov_dates, ibov_vals, d) or 100.0)
        else:
            ibov_curve.append(100.0 * (1.105 ** (step / 252.0)) * (1.0 + _deterministic_wave("IBOV", step, 0.055)))

    ibov_daily_rets = [
        (ibov_curve[i] / ibov_curve[i - 1]) - 1.0
        for i in range(1, len(ibov_curve))
        if ibov_curve[i - 1] > 0
    ]

    # Top 12 active holdings for correlation & risk table
    top_holdings = sorted(active_holdings, key=lambda h: h.current_value_brl, reverse=True)[:12]
    asset_returns_map: dict[str, list[float]] = {}
    asset_risks: list[AssetRiskItem] = []

    for h in top_holdings:
        asset_obj = asset_db_map.get(h.asset_id)
        if not asset_obj or len(corr_timeline) < 5:
            asset_returns_map[h.ticker] = []
            asset_risks.append(
                AssetRiskItem(
                    asset_id=h.asset_id,
                    ticker=h.ticker,
                    name=h.name,
                    asset_class=h.asset_class,
                    asset_class_label=ASSET_CLASSES.get(h.asset_class, {}).get("label", h.asset_class),
                    weight_pct=h.current_weight_pct,
                    annualized_vol_pct=0.0,
                    max_drawdown_pct=0.0,
                    beta_vs_ibov=0.0,
                )
            )
            continue

        if asset_obj.asset_class == "renda_fixa":
            # Fixed income marked on the curve follows its own contracted rate (no artificial sine correlation)
            idx_kind = (asset_obj.rf_indexer or "CDI").upper()
            rf_r = 100.0 if asset_obj.rf_rate is None else float(asset_obj.rf_rate)
            if idx_kind == "PRE":
                eff_ann = rf_r
            elif idx_kind == "IPCA":
                eff_ann = (((1.0 + ipca_annual / 100.0) * (1.0 + rf_r / 100.0)) - 1.0) * 100.0
            else:
                cdi_d = (1.0 + cdi_annual / 100.0) ** (1.0 / 252.0) - 1.0
                eff_ann = (((1.0 + cdi_d * (rf_r / 100.0)) ** 252) - 1.0) * 100.0
            daily_rf = (1.0 + eff_ann / 100.0) ** (1.0 / 252.0) - 1.0
            px_series = [100.0 * ((1.0 + daily_rf) ** i) for i in range(len(corr_timeline))]
        else:
            sym = asset_obj.yahoo_symbol or infer_yahoo_symbol(asset_obj.ticker, asset_obj.asset_class)
            h_dates, h_vals = _load_symbol_history(db, sym) if sym else ([], [])
            if len(h_dates) >= 20:
                px_native = [
                    (_lookup_forward_fill(h_dates, h_vals, d) or float(asset_obj.last_price or 1.0))
                    for d in corr_timeline
                ]
            else:
                syn = _build_synthetic_asset_series(asset_obj, corr_timeline)
                px_native = [syn[d] for d in corr_timeline]

            px_series = [
                p * (usd_curve[d] if asset_obj.currency == "USD" else 1.0)
                for p, d in zip(px_native, corr_timeline)
            ]

        rets = [
            (px_series[i] / px_series[i - 1]) - 1.0
            for i in range(1, len(px_series))
            if px_series[i - 1] > 0
        ]
        asset_returns_map[h.ticker] = rets
        a_vol = _std(rets) * math.sqrt(252.0) * 100.0
        a_mdd = _max_drawdown_from_prices(px_series)
        a_beta = _beta(rets, ibov_daily_rets)

        asset_risks.append(
            AssetRiskItem(
                asset_id=h.asset_id,
                ticker=h.ticker,
                name=h.name,
                asset_class=h.asset_class,
                asset_class_label=ASSET_CLASSES.get(h.asset_class, {}).get("label", h.asset_class),
                weight_pct=h.current_weight_pct,
                annualized_vol_pct=round(a_vol, 2),
                max_drawdown_pct=round(a_mdd, 2),
                beta_vs_ibov=round(a_beta, 2),
            )
        )

    tickers = [h.ticker for h in top_holdings]
    matrix: list[list[float]] = []
    pair_list: list[CorrelationPair] = []

    for i, t_a in enumerate(tickers):
        row: list[float] = []
        for j, t_b in enumerate(tickers):
            if i == j:
                val = 1.0
            else:
                val = round(_pearson(asset_returns_map[t_a], asset_returns_map[t_b]), 2)
                if j > i:
                    pair_list.append(CorrelationPair(ticker_a=t_a, ticker_b=t_b, correlation=val))
            row.append(val)
        matrix.append(row)

    avg_corr = round(_mean([p.correlation for p in pair_list]), 2) if pair_list else 0.0
    highest_pair = max(pair_list, key=lambda p: p.correlation) if pair_list else None
    lowest_pair = min(pair_list, key=lambda p: p.correlation) if pair_list else None

    # 5. Automated Educational Diversification Alerts
    alerts: list[RiskAlert] = []
    if not active_holdings:
        alerts.append(
            RiskAlert(
                level="info",
                title="Carteira sem posições ativas",
                detail="Cadastre ativos e registre compras para acompanhar volatilidade, VaR, correlação e alertas de diversificação.",
            )
        )
    else:
        top_asset = max(active_holdings, key=lambda h: h.current_weight_pct)
        if top_asset.current_weight_pct > 22.0:
            alerts.append(
                RiskAlert(
                    level="warning",
                    title=f"Concentração elevada em {top_asset.ticker} ({top_asset.current_weight_pct:.1f}%)",
                    detail="Manter mais de 20% em um único ativo aumenta o risco idiossincrático. Use a Calculadora de Aporte para diluir aos poucos.",
                )
            )
        else:
            alerts.append(
                RiskAlert(
                    level="good",
                    title=f"Concentração individual controlada (maior peso: {top_asset.ticker} com {top_asset.current_weight_pct:.1f}%)",
                    detail=f"Sua carteira possui {len(active_holdings)} ativos ativos e {effective_n:.1f} ativos efetivos (HHI {hhi:.2f}).",
                )
            )

        if summary.usd_exposure_pct < 10.0:
            alerts.append(
                RiskAlert(
                    level="warning",
                    title=f"Baixa proteção cambial ({summary.usd_exposure_pct:.1f}% em USD)",
                    detail="Ter ao menos 15%–25% em moeda forte ajuda a proteger o patrimônio em cenários de estresse local.",
                )
            )
        elif summary.usd_exposure_pct <= 40.0:
            alerts.append(
                RiskAlert(
                    level="good",
                    title=f"Exposição internacional equilibrada ({summary.usd_exposure_pct:.1f}% em USD)",
                    detail="Boa diversificação geográfica e cambial sem perder o vínculo com gastos em reais.",
                )
            )
        else:
            alerts.append(
                RiskAlert(
                    level="info",
                    title=f"Forte exposição ao dólar ({summary.usd_exposure_pct:.1f}% em USD)",
                    detail="A variação cambial terá impacto relevante na volatilidade em BRL no curto prazo.",
                )
            )

        if highest_pair and highest_pair.correlation >= 0.72:
            alerts.append(
                RiskAlert(
                    level="warning",
                    title=f"Correlação alta entre {highest_pair.ticker_a} e {highest_pair.ticker_b} ({highest_pair.correlation:+.2f})",
                    detail="Esses dois ativos tendem a se mover juntos; avalie se trazem diversificação real ou sobreposição de risco.",
                )
            )
        elif pair_list:
            alerts.append(
                RiskAlert(
                    level="good",
                    title=f"Correlação média saudável ({avg_corr:+.2f})",
                    detail="Os ativos combinam diferentes motores de retorno, reduzindo a volatilidade conjunta da carteira.",
                )
            )

        has_post_fixed = any(
            f.name == "Pós-Fixado (CDI/Selic)" and f.weight_pct >= 5.0 for f in by_risk_factor
        )
        if not has_post_fixed:
            alerts.append(
                RiskAlert(
                    level="info",
                    title="Sem reserva pós-fixada (CDI/Selic) relevante",
                    detail="Ter uma parcela líquida atrelada ao CDI reduz o drawdown e permite aproveitar quedas da bolsa.",
                )
            )

    metrics = RiskMetrics(
        period=period,
        annualized_return_pct=round(ann_return, 2),
        annualized_vol_pct=round(ann_vol, 2),
        sharpe_ratio=round(sharpe, 2),
        sortino_ratio=round(sortino, 2),
        max_drawdown_pct=round(max_dd, 2),
        max_drawdown_peak_date=max_dd_peak_date,
        max_drawdown_trough_date=max_dd_trough_date,
        beta_vs_ibov=round(beta_port, 2),
        var_95_daily_pct=round(var_pct, 2),
        var_95_daily_brl=round(var_brl, 2),
        effective_asset_count=round(effective_n, 1),
        hhi_index=round(hhi, 3),
        top3_concentration_pct=round(top3_pct, 2),
        data_mode=data_mode,
    )

    return RiskAnalysisResponse(
        metrics=metrics,
        drawdown_series=drawdown_series,
        correlation=CorrelationMatrix(
            tickers=tickers,
            matrix=matrix,
            average_correlation=avg_corr,
            highest_pair=highest_pair,
            lowest_pair=lowest_pair,
        ),
        by_sector=by_sector,
        by_risk_factor=by_risk_factor,
        asset_risks=asset_risks,
        alerts=alerts,
    )
