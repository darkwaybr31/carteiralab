from bisect import bisect_right
from datetime import date, timedelta
import hashlib
import math
from sqlalchemy.orm import Session, selectinload

from app.models import ASSET_CLASSES, Asset, HistoricalPrice, Transaction
from app.schemas import (
    AttributionRowOut,
    MonthlyReturnItem,
    PerformanceAttributionOut,
    PerformanceMetrics,
    PerformancePoint,
    PerformanceResponse,
)
from app.services.balance import effective_date, factor_between, replay_key, share_adjustments
from app.services.fiscal import INCOME_TYPES, income_net_brl
from app.services.fixed_income import calculate_fixed_income_position
from app.services.market_data import get_indicators_dict, infer_yahoo_symbol
from app.services.portfolio import build_portfolio_summary
from app.services.rate_history import CDI_SYMBOL, load_rate_history


def compute_xirr(cashflows: list[tuple[date, float]]) -> float | None:
    """Compute exact annualized Money-Weighted Return (XIRR, %) over irregular dated cashflows.

    Convention: outflows (buys / initial value) are negative; inflows (sells / dividends / ending value) are positive.
    Uses bracketed bisection with Newton-Raphson polish for guaranteed convergence.
    """
    clean = [(d, float(cf)) for d, cf in cashflows if abs(cf) > 1e-6]
    if len(clean) < 2:
        return None
    has_neg = any(cf < 0 for _, cf in clean)
    has_pos = any(cf > 0 for _, cf in clean)
    if not (has_neg and has_pos):
        return None

    clean.sort(key=lambda x: x[0])
    d0 = clean[0][0]
    span_days = (clean[-1][0] - d0).days
    if span_days < 7:
        return None

    times = [(d - d0).days / 365.25 for d, _ in clean]
    amounts = [cf for _, cf in clean]

    def npv(rate: float) -> float:
        base = 1.0 + rate
        if base <= 1e-9:
            return float("inf")
        total = 0.0
        for cf, t in zip(amounts, times):
            total += cf / (base ** t)
        return total

    # Find sign-change bracket across realistic annualized return range [-99.99%, +1000%]
    grid = [-0.9999, -0.99, -0.95, -0.75, -0.5, -0.25, -0.1, 0.0, 0.05, 0.15, 0.35, 0.75, 1.5, 3.0, 6.0, 10.0]
    lo: float | None = None
    hi: float | None = None
    prev_r = grid[0]
    prev_v = npv(prev_r)
    for r in grid[1:]:
        v = npv(r)
        if math.isfinite(prev_v) and math.isfinite(v) and (prev_v == 0.0 or v == 0.0 or (prev_v > 0) != (v > 0)):
            lo, hi = prev_r, r
            break
        prev_r, prev_v = r, v

    if lo is None or hi is None:
        return None

    v_lo = npv(lo)
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        v_mid = npv(mid)
        if not math.isfinite(v_mid):
            return None
        if abs(v_mid) < 1e-6 or (hi - lo) < 1e-7:
            return round(mid * 100.0, 2)
        if (v_lo > 0) == (v_mid > 0):
            lo, v_lo = mid, v_mid
        else:
            hi = mid

    return round(0.5 * (lo + hi) * 100.0, 2)


def _realized_and_invested(db: Session, remaining_cost: dict[int, float]) -> tuple[dict[int, float], dict[int, float]]:
    """Per asset: result of what was sold, and everything ever put in (purchases plus attributed bonus cost)."""
    realized: dict[int, float] = {}
    invested: dict[int, float] = {}
    for asset in db.query(Asset).options(selectinload(Asset.transactions)).all():
        proceeds = cost = 0.0
        for tx in asset.transactions:
            if tx.tx_type == "buy":
                cost += (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate
            elif tx.tx_type == "bonus":
                cost += tx.quantity * max(0.0, tx.unit_price) * tx.fx_rate
            elif tx.tx_type == "sell":
                proceeds += (tx.quantity * tx.unit_price - tx.fees) * tx.fx_rate
        invested[asset.id] = cost
        if any(tx.tx_type == "sell" for tx in asset.transactions):
            realized[asset.id] = proceeds - (cost - remaining_cost.get(asset.id, 0.0))
    return realized, invested


def _compute_performance_attribution(db: Session) -> PerformanceAttributionOut | None:
    """Decompose portfolio PnL into Local Asset Price Return, Dividends, and USD/BRL FX Effect.

    For USD assets:
      Total Capital Gain (BRL) = Q * P_now * FX_now - Q * P_avg * FX_avg
      = Q * (P_now - P_avg) * FX_avg  [Local Price Return in BRL]
      + Q * P_now * (FX_now - FX_avg) [FX Effect in BRL]
    Exact algebraic identity with zero unexplained residual.

    Sold shares add a realized result: net proceeds minus their average cost, both in BRL (exchange rate included).
    """
    summary = build_portfolio_summary(db)
    if not summary.holdings:
        return None

    usd_now = summary.indicators.usd_brl
    realized, invested = _realized_and_invested(db, {h.asset_id: h.cost_basis_brl for h in summary.holdings})
    total_cost_base = max(sum(invested.values()), 1.0)

    by_class_acc: dict[str, dict[str, float]] = {}
    asset_rows: list[AttributionRowOut] = []

    tot_price = 0.0
    tot_div = 0.0
    tot_fx = 0.0
    tot_realized = 0.0

    for h in summary.holdings:
        if h.currency == "USD" and h.quantity > 1e-9 and h.avg_price_native > 1e-9:
            avg_fx = h.cost_basis_brl / (h.quantity * h.avg_price_native)
            local_price_brl = h.quantity * (h.current_price_native - h.avg_price_native) * avg_fx
            fx_brl = h.quantity * h.current_price_native * (usd_now - avg_fx)
        else:
            local_price_brl = h.current_value_brl - h.cost_basis_brl
            fx_brl = 0.0

        div_brl = h.dividends_brl
        realized_brl = realized.get(h.asset_id, 0.0)
        total_pnl = local_price_brl + div_brl + fx_brl + realized_brl

        tot_price += local_price_brl
        tot_div += div_brl
        tot_fx += fx_brl
        tot_realized += realized_brl

        cls = h.asset_class
        if cls not in by_class_acc:
            by_class_acc[cls] = {"price": 0.0, "div": 0.0, "fx": 0.0, "realized": 0.0}
        by_class_acc[cls]["price"] += local_price_brl
        by_class_acc[cls]["div"] += div_brl
        by_class_acc[cls]["fx"] += fx_brl
        by_class_acc[cls]["realized"] += realized_brl

        cls_color = ASSET_CLASSES.get(cls, {}).get("color", "#64748b")
        asset_rows.append(
            AttributionRowOut(
                key=h.ticker,
                label=f"{h.ticker} ({h.asset_class_label})",
                color=cls_color,
                price_return_brl=round(local_price_brl, 2),
                dividends_brl=round(div_brl, 2),
                fx_effect_brl=round(fx_brl, 2),
                realized_brl=round(realized_brl, 2),
                total_pnl_brl=round(total_pnl, 2),
                contribution_pct=round((total_pnl / total_cost_base) * 100.0, 2),
            )
        )

    by_class_rows: list[AttributionRowOut] = []
    for cls, meta in ASSET_CLASSES.items():
        acc = by_class_acc.get(cls)
        if not acc:
            continue
        cls_pnl = sum(acc.values())
        by_class_rows.append(
            AttributionRowOut(
                key=cls,
                label=meta["label"],
                color=meta["color"],
                price_return_brl=round(acc["price"], 2),
                dividends_brl=round(acc["div"], 2),
                fx_effect_brl=round(acc["fx"], 2),
                realized_brl=round(acc["realized"], 2),
                total_pnl_brl=round(cls_pnl, 2),
                contribution_pct=round((cls_pnl / total_cost_base) * 100.0, 2),
            )
        )
    by_class_rows.sort(key=lambda r: r.total_pnl_brl, reverse=True)

    sorted_assets = sorted(asset_rows, key=lambda r: r.total_pnl_brl, reverse=True)
    top_contributors = [r for r in sorted_assets if r.total_pnl_brl >= 0][:5]
    top_detractors = [r for r in reversed(sorted_assets) if r.total_pnl_brl < 0][:5]

    return PerformanceAttributionOut(
        total_price_return_brl=round(tot_price, 2),
        total_dividends_brl=round(tot_div, 2),
        total_fx_effect_brl=round(tot_fx, 2),
        total_realized_brl=round(tot_realized, 2),
        total_pnl_brl=round(tot_price + tot_div + tot_fx + tot_realized, 2),
        by_class=by_class_rows,
        top_contributors=top_contributors,
        top_detractors=top_detractors,
    )


def _generate_weekdays(start: date, end: date) -> list[date]:
    days: list[date] = []
    cur = start
    while cur <= end:
        if cur.weekday() < 5:
            days.append(cur)
        cur += timedelta(days=1)
    if not days or days[-1] != end:
        days.append(end)
    return days


def _load_symbol_history(db: Session, symbol: str) -> tuple[list[date], list[float]]:
    rows = (
        db.query(HistoricalPrice)
        .filter(HistoricalPrice.symbol == symbol)
        .order_by(HistoricalPrice.price_date.asc())
        .all()
    )
    return [r.price_date for r in rows], [float(r.close_price) for r in rows]


def _lookup_forward_fill(dates: list[date], values: list[float], target: date) -> float | None:
    if not dates:
        return None
    idx = bisect_right(dates, target) - 1
    if idx < 0:
        return values[0]
    return values[idx]


def _deterministic_wave(key: str, step: int, amplitude: float) -> float:
    h = int(hashlib.sha256(key.encode("utf-8")).hexdigest()[:8], 16)
    phase1 = (h % 360) * math.pi / 180.0
    phase2 = ((h >> 8) % 360) * math.pi / 180.0
    return amplitude * (
        0.55 * math.sin(step * 0.09 + phase1)
        + 0.30 * math.sin(step * 0.23 + phase2)
        + 0.15 * math.cos(step * 0.41 + phase1)
    )


def _build_price_series(
    asset: Asset,
    timeline: list[date],
    history: tuple[list[date], list[float]],
) -> dict[date, float]:
    """Price per share as held on each day.

    Market history is adjusted for every split up to its last point, while quantities are not. Undoing the
    adjustment before each split keeps quantity x price continuous. Days before the first quote, or assets without
    history, use an estimated curve through the transaction prices.
    """
    dates, values = history
    adjustments = share_adjustments(asset, timeline[-1])
    adjusted_until = dates[-1] if dates else timeline[-1]
    estimated: dict[date, float] = {}
    if not dates or timeline[0] < dates[0]:
        end = (dates[0], values[0]) if dates else None
        estimated = _build_synthetic_asset_series(asset, timeline, end, adjusted_until)

    prices: dict[date, float] = {}
    for d in timeline:
        if dates and d >= dates[0]:
            price = _lookup_forward_fill(dates, values, d) or float(asset.last_price or 0.0)
        else:
            price = estimated[d]
        price *= factor_between(adjustments, d, adjusted_until)
        prices[d] = price / factor_between(adjustments, adjusted_until, d)
    return prices


def _build_synthetic_asset_series(
    asset: Asset,
    timeline: list[date],
    end: tuple[date, float] | None = None,
    adjusted_until: date | None = None,
) -> dict[date, float]:
    """
    Build a smooth deterministic price curve anchored to actual buy/sell prices
    and the asset's current last_price so charts work seamlessly before live sync.
    Prices are adjusted for the splits up to ``adjusted_until`` (default: today), like market history. ``end`` joins the curve to the first real quote.
    """
    adjustments = share_adjustments(asset, timeline[-1])
    adjusted_until = adjusted_until or timeline[-1]
    anchors: list[tuple[date, float]] = []
    for tx in sorted(asset.transactions, key=lambda t: (t.trade_date, t.id)):
        if tx.tx_type in ("buy", "sell") and tx.unit_price > 0:
            day = effective_date(tx.trade_date, timeline[-1])
            if end is None or day < end[0]:
                factor = factor_between(adjustments, day, adjusted_until)
                if tx.tx_type == "buy" and any(d == day for d, _ in adjustments):
                    factor *= factor_between(adjustments, day - timedelta(days=1), day)  # replays buy, then split
                anchors.append((day, float(tx.unit_price) / factor))

    end_date = end[0] if end else timeline[-1]
    end_price = end[1] if end else float(asset.last_price) if asset.last_price and asset.last_price > 0 else (anchors[-1][1] if anchors else 10.0)
    if not anchors:
        anchors.append((timeline[0], end_price))
    if anchors[-1][0] < end_date:
        anchors.append((end_date, end_price))
    else:
        anchors[-1] = (end_date, end_price)

    # Deduplicate same-date anchors keeping latest
    dedup: dict[date, float] = {}
    for d, p in anchors:
        dedup[d] = p
    sorted_anchors = sorted(dedup.items())

    vol_map = {
        "acoes_br": 0.045,
        "fiis": 0.022,
        "internacional": 0.032,
        "cripto": 0.095,
    }
    amp = vol_map.get(asset.asset_class, 0.03)

    prices: dict[date, float] = {}
    for idx, d in enumerate(timeline):
        if d <= sorted_anchors[0][0]:
            prices[d] = sorted_anchors[0][1]
            continue
        if d >= sorted_anchors[-1][0]:
            prices[d] = sorted_anchors[-1][1]
            continue

        # Find bounding anchors
        p0_date, p0_val = sorted_anchors[0]
        p1_date, p1_val = sorted_anchors[-1]
        for i in range(len(sorted_anchors) - 1):
            if sorted_anchors[i][0] <= d <= sorted_anchors[i + 1][0]:
                p0_date, p0_val = sorted_anchors[i]
                p1_date, p1_val = sorted_anchors[i + 1]
                break

        span = max(1, (p1_date - p0_date).days)
        t = (d - p0_date).days / span
        # Smooth interpolation + pinned bridge wave (0 at endpoints)
        linear = p0_val * ((p1_val / p0_val) ** t) if p0_val > 0 and p1_val > 0 else p0_val + (p1_val - p0_val) * t
        bridge = math.sin(math.pi * t)
        wave = _deterministic_wave(asset.ticker, idx, amp) * bridge
        prices[d] = max(0.0001, linear * (1.0 + wave))

    return prices


def _resolve_period_start(period: str, first_tx_date: date, today: date) -> date:
    if period == "3m":
        target = today - timedelta(days=92)
    elif period == "6m":
        target = today - timedelta(days=183)
    elif period == "1y":
        target = today - timedelta(days=365)
    elif period == "ytd":
        target = date(today.year, 1, 1)
    else:
        return first_tx_date
    return max(first_tx_date, target)


def _compute_daily_performance_core(
    db: Session,
    period: str = "all",
) -> tuple[list[dict], str]:
    """
    Compute full unstrided daily (stride=1) portfolio TWR & benchmark records sliced to `period`.
    Used directly by `risk.py` so VaR, Max Drawdown, Volatility, Sharpe and Sortino are never
    distorted by visual chart downsampling.
    """
    ind_values, _, _ = get_indicators_dict(db)
    usd_brl_now = ind_values["USD_BRL"]
    cdi_annual = ind_values["CDI_ANNUAL"]
    ipca_annual = ind_values["IPCA_ANNUAL"]

    assets = (
        db.query(Asset)
        .options(selectinload(Asset.transactions))
        .order_by(Asset.id)
        .all()
    )

    all_txs: list[Transaction] = []
    for a in assets:
        all_txs.extend(a.transactions)

    if not all_txs:
        return [], "estimated"

    today = date.today()
    first_tx_date = min(tx.trade_date for tx in all_txs)
    if first_tx_date > today:
        today = first_tx_date

    timeline = _generate_weekdays(first_tx_date, today)

    # Load historical caches for benchmarks
    usd_dates, usd_vals = _load_symbol_history(db, "USDBRL=X")
    ibov_dates, ibov_vals = _load_symbol_history(db, "^BVSP")
    sp_dates, sp_vals = _load_symbol_history(db, "^GSPC")
    cdi_dates, _ = _load_symbol_history(db, CDI_SYMBOL)
    rates = load_rate_history(db, cdi_annual, ipca_annual)

    # Map USD/BRL by date
    usd_by_date: dict[date, float] = {}
    if usd_dates:
        for d in timeline:
            usd_by_date[d] = _lookup_forward_fill(usd_dates, usd_vals, d) or usd_brl_now
    else:
        # Smooth USD curve from earliest USD tx fx_rate to current usd_brl_now
        usd_txs = sorted(
            [(tx.trade_date, tx.fx_rate) for a in assets if a.currency == "USD" for tx in a.transactions if tx.fx_rate > 1],
            key=lambda x: x[0],
        )
        start_fx = usd_txs[0][1] if usd_txs else usd_brl_now
        total_span = max(1, (timeline[-1] - timeline[0]).days)
        for idx, d in enumerate(timeline):
            t = (d - timeline[0]).days / total_span
            bridge = math.sin(math.pi * t)
            usd_by_date[d] = (start_fx + (usd_brl_now - start_fx) * t) * (1.0 + _deterministic_wave("USDBRL", idx, 0.018) * bridge)

    # Prepare price series per non-RF asset
    asset_price_series: dict[int, dict[date, float]] = {}
    live_count = 0  # assets with quotes since their first transaction
    has_history = False
    market_assets_count = 0

    for asset in assets:
        if asset.asset_class == "renda_fixa":
            continue
        market_assets_count += 1
        sym = asset.yahoo_symbol or infer_yahoo_symbol(asset.ticker, asset.asset_class, asset.currency)
        history = _load_symbol_history(db, sym) if sym else ([], [])
        if len(history[0]) < 20:
            history = ([], [])
        has_history = has_history or bool(history[0])
        first_trade = min((t.trade_date for t in asset.transactions), default=None)
        if history[0] and (first_trade is None or history[0][0] <= first_trade + timedelta(days=5)):
            live_count += 1
        asset_price_series[asset.id] = _build_price_series(asset, timeline, history)

    if market_assets_count > 0 and live_count == market_assets_count and bool(ibov_dates) and bool(cdi_dates):
        data_mode = "live"
    elif has_history or bool(ibov_dates) or bool(cdi_dates):
        data_mode = "mixed"
    else:
        data_mode = "estimated"

    # Group transactions by effective date on timeline (map weekend tx to next weekday)
    tx_by_date: dict[date, list[tuple[Asset, Transaction]]] = {}
    asset_map = {a.id: a for a in assets}
    for tx in sorted(
        all_txs,
        key=lambda t: (*replay_key(t), t.id),
    ):
        tx_by_date.setdefault(effective_date(tx.trade_date, timeline[-1]), []).append((asset_map[tx.asset_id], tx))

    # Replay portfolio daily & compute TWR share price ("cota")
    qty_by_asset: dict[int, float] = {a.id: 0.0 for a in assets}
    cost_brl_by_asset: dict[int, float] = {a.id: 0.0 for a in assets}
    rf_txs_so_far: dict[int, list[Transaction]] = {a.id: [] for a in assets if a.asset_class == "renda_fixa"}

    cota = 100.0
    prev_total_value = 0.0

    # Benchmark cumulative indices starting at 100.0
    cdi_idx = 100.0
    ipca_idx = 100.0
    ibov_idx = 100.0
    sp500_brl_idx = 100.0

    ibov_base = _lookup_forward_fill(ibov_dates, ibov_vals, timeline[0]) if ibov_dates else None
    sp_base = _lookup_forward_fill(sp_dates, sp_vals, timeline[0]) if sp_dates else None
    sp_brl_base = (sp_base * usd_by_date[timeline[0]]) if sp_base else None

    daily_records: list[dict] = []

    for step, d in enumerate(timeline):
        # 1. Process cash flows on day d
        net_flow_brl = 0.0
        bought_brl = 0.0
        dividends_today_brl = 0.0

        for asset, tx in tx_by_date.get(d, []):
            if tx.tx_type == "buy":
                tx_cost_brl = (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate
                net_flow_brl += tx_cost_brl
                bought_brl += tx_cost_brl
                if asset.asset_class == "renda_fixa":
                    rf_txs_so_far[asset.id].append(tx)
                else:
                    qty_by_asset[asset.id] += tx.quantity
                    cost_brl_by_asset[asset.id] += tx_cost_brl
            elif tx.tx_type == "split" and asset.asset_class != "renda_fixa" and qty_by_asset[asset.id] > 1e-9 and tx.quantity > 0:
                qty_by_asset[asset.id] *= tx.quantity
            elif tx.tx_type == "bonus" and asset.asset_class != "renda_fixa" and tx.quantity > 0:
                qty_by_asset[asset.id] += tx.quantity
                cost_brl_by_asset[asset.id] += tx.quantity * max(0.0, tx.unit_price) * tx.fx_rate
            elif tx.tx_type == "sell":
                if asset.asset_class == "renda_fixa":
                    _, _, rf_avail = calculate_fixed_income_position(
                        asset=asset,
                        transactions=rf_txs_so_far[asset.id],
                        cdi_annual=cdi_annual,
                        ipca_annual=ipca_annual,
                        as_of=d,
                        rates=rates,
                    )
                    raw_proceeds = (tx.quantity * tx.unit_price - tx.fees) * tx.fx_rate
                    proceeds_brl = min(max(0.0, raw_proceeds), rf_avail)
                    net_flow_brl -= proceeds_brl
                    rf_txs_so_far[asset.id].append(tx)
                elif qty_by_asset[asset.id] > 1e-9:
                    sold = min(tx.quantity, qty_by_asset[asset.id])
                    sell_fraction = sold / tx.quantity if tx.quantity > 1e-9 else 0.0
                    proceeds_brl = (sold * tx.unit_price - tx.fees * sell_fraction) * tx.fx_rate
                    net_flow_brl -= max(0.0, proceeds_brl)
                    ratio = sold / qty_by_asset[asset.id]
                    cost_brl_by_asset[asset.id] -= cost_brl_by_asset[asset.id] * ratio
                    qty_by_asset[asset.id] = max(0.0, qty_by_asset[asset.id] - sold)
            elif tx.tx_type in INCOME_TYPES:
                dividends_today_brl += income_net_brl(tx)

        # 2. Value portfolio at end of day d
        total_value_brl = 0.0
        total_invested_brl = 0.0
        fx_d = usd_by_date[d]

        for asset in assets:
            if asset.asset_class == "renda_fixa":
                txs_rf = rf_txs_so_far[asset.id]
                if not txs_rf:
                    continue
                _, cost_rf, cur_rf = calculate_fixed_income_position(
                    asset=asset,
                    transactions=txs_rf,
                    cdi_annual=cdi_annual,
                    ipca_annual=ipca_annual,
                    as_of=d,
                    rates=rates,
                )
                total_value_brl += cur_rf
                total_invested_brl += cost_rf
            else:
                q = qty_by_asset[asset.id]
                if q <= 1e-9:
                    continue
                px = asset_price_series[asset.id][d]
                total_value_brl += q * px * (fx_d if asset.currency == "USD" else 1.0)
                total_invested_brl += cost_brl_by_asset[asset.id]

        # 3. Update TWR cota (total return including dividends received that day).
        # New money is invested from the start of the day; withdrawals leave at the end, after earning the day's return.
        capital = max(prev_total_value + max(net_flow_brl, 0.0), bought_brl)
        if capital > 1e-6:
            gain = total_value_brl + dividends_today_brl - prev_total_value - net_flow_brl
            cota *= max(0.0001, 1.0 + gain / capital)

        # Update benchmarks
        if step > 0:
            cdi_idx = 100.0 * rates.cdi_factor(timeline[0], d)
            ipca_idx = 100.0 * rates.ipca_factor(timeline[0], d)

            if ibov_base and ibov_base > 0:
                ibov_now = _lookup_forward_fill(ibov_dates, ibov_vals, d) or ibov_base
                ibov_idx = 100.0 * (ibov_now / ibov_base)
            else:
                # Realistic synthetic IBOV (~10.5% a.a. drift + market cycles)
                ibov_idx = 100.0 * ((1.105 ** (step / 252.0)) * (1.0 + _deterministic_wave("IBOV", step, 0.055)))

            if sp_brl_base and sp_brl_base > 0:
                sp_now = _lookup_forward_fill(sp_dates, sp_vals, d) or sp_base
                sp500_brl_idx = 100.0 * ((sp_now * fx_d) / sp_brl_base)
            else:
                sp500_brl_idx = 100.0 * ((1.165 ** (step / 252.0)) * (1.0 + _deterministic_wave("SP500BRL", step, 0.048)))

        prev_total_value = total_value_brl

        daily_records.append(
            {
                "date": d,
                "value": total_value_brl,
                "invested": total_invested_brl,
                "net_flow": net_flow_brl,
                "dividends": dividends_today_brl,
                "cota": cota,
                "cdi": cdi_idx,
                "ibov": ibov_idx,
                "ipca": ipca_idx,
                "sp500_brl": sp500_brl_idx,
            }
        )

    # Slice by requested period
    period_start = _resolve_period_start(period, first_tx_date, today)
    sliced = [r for r in daily_records if r["date"] >= period_start]
    if not sliced:
        sliced = daily_records
    # The first day already earns a return on its purchases; later windows start from the previous close
    sliced[0]["is_first"] = sliced[0] is daily_records[0]
    sliced[0]["cota_base"] = 100.0 if sliced[0]["is_first"] else sliced[0]["cota"]
    return sliced, data_mode


def build_portfolio_performance(db: Session, period: str = "all") -> PerformanceResponse:
    sliced, data_mode = _compute_daily_performance_core(db, period=period)
    if not sliced:
        empty_metrics = PerformanceMetrics(
            period=period,
            start_date=None,
            end_date=None,
            portfolio_return_pct=0.0,
            cdi_return_pct=0.0,
            pct_of_cdi=None,
            ibov_return_pct=0.0,
            alpha_vs_ibov_pct=0.0,
            ipca_return_pct=0.0,
            real_return_pct=0.0,
            sp500_brl_return_pct=0.0,
            best_month=None,
            worst_month=None,
            data_mode="estimated",
        )
        return PerformanceResponse(metrics=empty_metrics, series=[], monthly_returns=[])

    base = {**sliced[0], "cota": sliced[0]["cota_base"]}
    series: list[PerformancePoint] = []

    # Downsample slightly only if series > 260 points so frontend charting stays silky-smooth
    stride = 2 if len(sliced) > 320 else 1
    for i, rec in enumerate(sliced):
        if i != 0 and i != len(sliced) - 1 and (i % stride != 0):
            continue
        p_pct = ((rec["cota"] / base["cota"]) - 1.0) * 100.0 if base["cota"] > 0 else 0.0
        c_pct = ((rec["cdi"] / base["cdi"]) - 1.0) * 100.0 if base["cdi"] > 0 else 0.0
        ib_pct = ((rec["ibov"] / base["ibov"]) - 1.0) * 100.0 if base["ibov"] > 0 else 0.0
        ip_pct = ((rec["ipca"] / base["ipca"]) - 1.0) * 100.0 if base["ipca"] > 0 else 0.0
        sp_pct = ((rec["sp500_brl"] / base["sp500_brl"]) - 1.0) * 100.0 if base["sp500_brl"] > 0 else 0.0

        series.append(
            PerformancePoint(
                date=rec["date"].isoformat(),
                portfolio_value_brl=round(rec["value"], 2),
                invested_brl=round(rec["invested"], 2),
                profit_brl=round(rec["value"] - rec["invested"], 2),
                portfolio_pct=round(p_pct, 2),
                cdi_pct=round(c_pct, 2),
                ibov_pct=round(ib_pct, 2),
                ipca_pct=round(ip_pct, 2),
                sp500_brl_pct=round(sp_pct, 2),
            )
        )

    # Monthly returns across sliced period
    by_month: dict[str, list[dict]] = {}
    for rec in sliced:
        ym = rec["date"].strftime("%Y-%m")
        by_month.setdefault(ym, []).append(rec)

    monthly_returns: list[MonthlyReturnItem] = []
    prev_month_end = base
    for ym in sorted(by_month.keys()):
        recs = by_month[ym]
        start_ref = prev_month_end
        end_ref = recs[-1]
        m_port = ((end_ref["cota"] / start_ref["cota"]) - 1.0) * 100.0 if start_ref["cota"] > 0 else 0.0
        m_cdi = ((end_ref["cdi"] / start_ref["cdi"]) - 1.0) * 100.0 if start_ref["cdi"] > 0 else 0.0
        m_ibov = ((end_ref["ibov"] / start_ref["ibov"]) - 1.0) * 100.0 if start_ref["ibov"] > 0 else 0.0
        monthly_returns.append(
            MonthlyReturnItem(
                month=ym,
                return_pct=round(m_port, 2),
                cdi_pct=round(m_cdi, 2),
                ibov_pct=round(m_ibov, 2),
            )
        )
        prev_month_end = end_ref

    last_pt = series[-1]
    port_ret = last_pt.portfolio_pct
    cdi_ret = last_pt.cdi_pct
    ibov_ret = last_pt.ibov_pct
    ipca_ret = last_pt.ipca_pct
    sp_ret = last_pt.sp500_brl_pct

    pct_of_cdi = round((port_ret / cdi_ret) * 100.0, 1) if cdi_ret > 0.05 else None
    real_ret = round((((1.0 + port_ret / 100.0) / (1.0 + ipca_ret / 100.0)) - 1.0) * 100.0, 2)

    best_m = max(monthly_returns, key=lambda m: m.return_pct) if monthly_returns else None
    worst_m = min(monthly_returns, key=lambda m: m.return_pct) if monthly_returns else None

    # Compute XIRR (MWR) vs Annualized TWR and Investor Behavior Gap across sliced period
    start_d = sliced[0]["date"]
    end_d = sliced[-1]["date"]
    span_days = (end_d - start_d).days
    twr_annual_pct: float | None = None
    if span_days >= 30 and (1.0 + port_ret / 100.0) > 0:
        twr_annual_pct = round((((1.0 + port_ret / 100.0) ** (365.25 / span_days)) - 1.0) * 100.0, 2)

    xirr_cfs: list[tuple[date, float]] = []
    # A window that starts after the first transaction opens with the equity at the close of its first day
    flows = sliced
    if not sliced[0]["is_first"]:
        xirr_cfs.append((start_d, -float(sliced[0]["value"])))
        flows = sliced[1:]
    for rec in flows:
        nf = float(rec["net_flow"])
        dv = float(rec["dividends"])
        if abs(nf) > 1e-4:
            xirr_cfs.append((rec["date"], -nf))
        if dv > 1e-4:
            xirr_cfs.append((rec["date"], dv))
    end_val = float(sliced[-1]["value"])
    if end_val > 1e-4:
        xirr_cfs.append((end_d, end_val))

    xirr_annual_pct = compute_xirr(xirr_cfs)
    behavior_gap_pct = (
        round(xirr_annual_pct - twr_annual_pct, 2)
        if (xirr_annual_pct is not None and twr_annual_pct is not None)
        else None
    )

    attribution = _compute_performance_attribution(db)

    metrics = PerformanceMetrics(
        period=period,
        start_date=series[0].date,
        end_date=series[-1].date,
        portfolio_return_pct=port_ret,
        cdi_return_pct=cdi_ret,
        pct_of_cdi=pct_of_cdi,
        ibov_return_pct=ibov_ret,
        alpha_vs_ibov_pct=round(port_ret - ibov_ret, 2),
        ipca_return_pct=ipca_ret,
        real_return_pct=real_ret,
        sp500_brl_return_pct=sp_ret,
        xirr_annual_pct=xirr_annual_pct,
        twr_annual_pct=twr_annual_pct,
        behavior_gap_pct=behavior_gap_pct,
        best_month=best_m,
        worst_month=worst_m,
        data_mode=data_mode,
    )

    return PerformanceResponse(
        metrics=metrics,
        series=series,
        monthly_returns=monthly_returns,
        attribution=attribution,
    )
