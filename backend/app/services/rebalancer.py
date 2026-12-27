import math

from app.schemas import (
    HoldingPosition,
    PortfolioSummaryOut,
    RebalanceClassProjection,
    RebalanceRequest,
    RebalanceResponse,
    RebalanceSuggestion,
)


def _unit_price_brl(h: HoldingPosition, usd_brl: float) -> float:
    return h.current_price_native * (usd_brl if h.currency == "USD" else 1.0)


def _whole_units(h: HoldingPosition) -> bool:
    """B3 shares and quotas are bought in whole units; bonds, crypto and US assets accept fractions."""
    return h.currency == "BRL" and h.asset_class in ("acoes_br", "fiis", "internacional") and h.current_price_native > 1e-9


def _fit_whole_units(items: list[dict], ideal: dict[int, float], contribution: float, usd_brl: float) -> dict[int, float]:
    """Turn ideal amounts into buyable ones; what whole units leave over goes to the furthest order below its ideal."""
    amounts = dict(ideal)
    whole = {i["holding"].asset_id: _unit_price_brl(i["holding"], usd_brl) for i in items if _whole_units(i["holding"])}
    for asset_id, price in whole.items():
        amounts[asset_id] = math.floor(ideal[asset_id] / price + 1e-9) * price
    left = contribution - sum(amounts.values())

    while True:
        affordable = [a for a, price in whole.items() if price <= left + 1e-9]
        if not affordable:
            break
        neediest = max(affordable, key=lambda a: (ideal[a] - amounts[a]) / whole[a])
        # With a fractional order in the plan, only round up when it lands closer to the ideal amount
        if len(whole) < len(items) and (ideal[neediest] - amounts[neediest]) / whole[neediest] < 0.5:
            break
        amounts[neediest] += whole[neediest]
        left -= whole[neediest]

    fractional = [a for a in amounts if a not in whole]
    if fractional and left > 0:
        amounts[max(fractional, key=lambda a: ideal[a])] += left
    return amounts


def simulate_rebalance(summary: PortfolioSummaryOut, req: RebalanceRequest) -> RebalanceResponse:
    contribution = float(req.contribution_brl)
    current_total = float(summary.total_value_brl)
    projected_total = current_total + contribution
    usd_brl = summary.indicators.usd_brl

    eligible = [h for h in summary.holdings if h.target_weight_pct > 0]
    if not eligible:
        return RebalanceResponse(
            contribution_brl=round(contribution, 2),
            allocated_brl=0.0,
            unallocated_brl=round(contribution, 2),
            current_total_brl=round(current_total, 2),
            projected_total_brl=round(projected_total, 2),
            suggestions=[],
            class_projections=[
                RebalanceClassProjection(
                    asset_class=c.asset_class,
                    label=c.label,
                    color=c.color,
                    current_weight_pct=c.current_weight_pct,
                    post_weight_pct=c.current_weight_pct,
                    target_pct=c.target_pct,
                    suggested_amount_brl=0.0,
                )
                for c in summary.by_class
            ],
        )

    scored: list[dict] = []
    for h in eligible:
        ideal_val = projected_total * (h.target_weight_pct / 100.0)
        deficit = max(0.0, ideal_val - h.current_value_brl)
        scored.append({"holding": h, "ideal_val": ideal_val, "deficit": deficit})

    if req.only_underweight:
        candidates = [item for item in scored if item["deficit"] > 1e-6]
        use_deficit = True
        if not candidates:
            candidates = scored
            use_deficit = False
    else:
        candidates = scored
        use_deficit = False

    if use_deficit:
        candidates.sort(key=lambda x: (-x["deficit"], x["holding"].weight_diff_pct))
    else:
        candidates.sort(key=lambda x: -x["holding"].target_weight_pct)

    # One share that costs more than the whole contribution cannot be bought: leave the slot to another asset
    candidates = [
        c for c in candidates
        if not _whole_units(c["holding"]) or _unit_price_brl(c["holding"], usd_brl) <= contribution
    ]
    if req.max_assets is not None and len(candidates) > req.max_assets:
        candidates = candidates[: req.max_assets]

    def distribute(items: list[dict]) -> dict[int, float]:
        weights = [
            item["deficit"] if use_deficit else item["holding"].target_weight_pct
            for item in items
        ]
        total_w = sum(weights)
        ideal = {
            item["holding"].asset_id: contribution * (w / total_w if total_w > 1e-9 else 1.0 / len(items))
            for item, w in zip(items, weights)
        }
        return _fit_whole_units(items, ideal, contribution, usd_brl)

    # Respect min_order_brl strictly: iteratively remove smallest order below threshold,
    # including if even the last remaining order falls below min_order_brl.
    active = list(candidates)
    alloc_map = distribute(active) if active else {}
    while active:
        smallest = min(active, key=lambda x: alloc_map[x["holding"].asset_id])
        amount = alloc_map[smallest["holding"].asset_id]
        if amount > 0 and amount + 1e-6 >= req.min_order_brl:
            break
        active.remove(smallest)
        alloc_map = distribute(active) if active else {}

    suggestions: list[RebalanceSuggestion] = []
    class_added: dict[str, float] = {c.asset_class: 0.0 for c in summary.by_class}
    allocated_total = 0.0

    for item in active:
        h = item["holding"]
        suggested = round(alloc_map[h.asset_id], 2)
        if suggested <= 0:
            continue
        allocated_total += suggested
        class_added[h.asset_class] = class_added.get(h.asset_class, 0.0) + suggested

        unit_price_brl = _unit_price_brl(h, usd_brl)
        price_missing = unit_price_brl <= 1e-9
        if not price_missing:
            raw_units = suggested / unit_price_brl
            decimals = 0 if _whole_units(h) else 6 if h.asset_class == "cripto" else 4 if h.asset_class == "internacional" else 2
            est_units = round(raw_units, decimals)
        else:
            est_units = 0.0

        post_val = h.current_value_brl + suggested
        post_w = (post_val / projected_total * 100.0) if projected_total > 1e-9 else 0.0

        suggestions.append(
            RebalanceSuggestion(
                asset_id=h.asset_id,
                ticker=h.ticker,
                name=h.name,
                asset_class=h.asset_class,
                asset_class_label=h.asset_class_label,
                currency=h.currency,
                current_value_brl=round(h.current_value_brl, 2),
                current_weight_pct=round(h.current_weight_pct, 2),
                target_weight_pct=round(h.target_weight_pct, 2),
                deficit_brl=round(item["deficit"], 2),
                suggested_amount_brl=suggested,
                estimated_units=est_units,
                unit_price_brl=round(unit_price_brl, 2),
                post_value_brl=round(post_val, 2),
                post_weight_pct=round(post_w, 2),
                remaining_gap_pct=round(post_w - h.target_weight_pct, 2),
                price_missing=price_missing,
            )
        )

    suggestions.sort(key=lambda s: s.suggested_amount_brl, reverse=True)

    # Fix rounding drift on the top suggestion so allocated_brl matches contribution cleanly
    drift = round(contribution - allocated_total, 2)
    max_drift = max(0.10, 0.02 * len(suggestions))
    if suggestions and abs(drift) <= max_drift and abs(drift) > 0:
        top = suggestions[0]
        top.suggested_amount_brl = round(top.suggested_amount_brl + drift, 2)
        top.post_value_brl = round(top.current_value_brl + top.suggested_amount_brl, 2)
        top.post_weight_pct = round(top.post_value_brl / projected_total * 100.0, 2)
        top.remaining_gap_pct = round(top.post_weight_pct - top.target_weight_pct, 2)
        class_added[top.asset_class] = round(class_added.get(top.asset_class, 0.0) + drift, 2)
        allocated_total = round(allocated_total + drift, 2)

    class_projections: list[RebalanceClassProjection] = []
    for c in summary.by_class:
        added = round(class_added.get(c.asset_class, 0.0), 2)
        post_class_val = c.current_value_brl + added
        post_w = (post_class_val / projected_total * 100.0) if projected_total > 1e-9 else 0.0
        class_projections.append(
            RebalanceClassProjection(
                asset_class=c.asset_class,
                label=c.label,
                color=c.color,
                current_weight_pct=c.current_weight_pct,
                post_weight_pct=round(post_w, 2),
                target_pct=c.target_pct,
                suggested_amount_brl=added,
            )
        )

    return RebalanceResponse(
        contribution_brl=round(contribution, 2),
        allocated_brl=round(allocated_total, 2),
        unallocated_brl=round(max(0.0, contribution - allocated_total), 2),
        current_total_brl=round(current_total, 2),
        projected_total_brl=round(projected_total, 2),
        suggestions=suggestions,
        class_projections=class_projections,
    )
