from sqlalchemy.orm import Session, selectinload

from app.models import ASSET_CLASSES, AllocationTarget, Asset
from app.schemas import (
    ClassBreakdownItem,
    HoldingPosition,
    MarketIndicatorsOut,
    PortfolioSummaryOut,
)
from app.services.balance import apply_to_quantity, replay_key
from app.services.fiscal import INCOME_TYPES, income_net_brl
from app.services.fixed_income import calculate_fixed_income_position
from app.services.market_data import get_indicators_dict
from app.services.rate_history import RateHistory, load_rate_history


def _is_closed(asset: Asset, cdi_annual: float, ipca_annual: float, rates: RateHistory) -> bool:
    """Bought and fully sold: it keeps its history, but no longer takes a share of the class target."""
    if not any(tx.tx_type == "sell" for tx in asset.transactions):
        return False
    if asset.asset_class == "renda_fixa":
        _, _, value = calculate_fixed_income_position(asset, asset.transactions, cdi_annual, ipca_annual, rates=rates)
        return value < 0.05  # rounding left by the last redemption
    quantity = 0.0
    for tx in sorted(asset.transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        quantity = apply_to_quantity(quantity, tx.tx_type, tx.quantity)
    return quantity <= 1e-9


def realized_and_invested(asset: Asset, remaining_cost_brl: float) -> tuple[float, float]:
    """Result of what was sold (net proceeds minus its average cost) and everything ever put in, attributed bonus cost included."""
    invested = proceeds = 0.0
    sold = False
    for tx in asset.transactions:
        if tx.tx_type == "buy":
            invested += (tx.quantity * tx.unit_price + tx.fees) * tx.fx_rate
        elif tx.tx_type == "bonus":
            invested += tx.quantity * max(0.0, tx.unit_price) * tx.fx_rate
        elif tx.tx_type == "sell":
            sold = True
            proceeds += (tx.quantity * tx.unit_price - tx.fees) * tx.fx_rate
    return (proceeds - (invested - remaining_cost_brl) if sold else 0.0), invested


def _pct(part: float, base: float) -> float:
    return part / base * 100.0 if base > 1e-9 else 0.0


def ensure_default_targets(db: Session) -> dict[str, AllocationTarget]:
    targets: dict[str, AllocationTarget] = {}
    changed = False
    for code, meta in ASSET_CLASSES.items():
        row = db.get(AllocationTarget, code)
        if row is None:
            row = AllocationTarget(
                asset_class=code,
                label=meta["label"],
                target_pct=meta["default_target"],
                color=meta["color"],
            )
            db.add(row)
            changed = True
        targets[code] = row
    if changed:
        db.commit()
    return targets


def build_portfolio_summary(db: Session) -> PortfolioSummaryOut:
    targets_map = ensure_default_targets(db)
    ind_values, ind_sources, ind_updated = get_indicators_dict(db)
    usd_brl = ind_values["USD_BRL"]
    cdi_annual = ind_values["CDI_ANNUAL"]
    ipca_annual = ind_values["IPCA_ANNUAL"]

    assets = (
        db.query(Asset)
        .options(selectinload(Asset.transactions))
        .order_by(Asset.asset_class, Asset.ticker)
        .all()
    )

    # Pre-compute score sums per class for intra-class target distribution
    class_score_sums: dict[str, float] = {code: 0.0 for code in ASSET_CLASSES}
    rates = load_rate_history(db, cdi_annual, ipca_annual)
    closed_ids = {a.id for a in assets if _is_closed(a, cdi_annual, ipca_annual, rates)}
    for asset in assets:
        if asset.asset_class in class_score_sums and asset.id not in closed_ids:
            class_score_sums[asset.asset_class] += max(0.0, float(asset.target_score or 0.0))

    raw_positions: list[dict] = []
    total_value_brl = 0.0
    total_cost_brl = 0.0
    total_dividends_brl = 0.0
    total_realized_brl = 0.0
    total_invested_brl = 0.0
    usd_value_brl = 0.0

    for asset in assets:
        dividends_brl = sum(
            income_net_brl(tx)
            for tx in asset.transactions
            if tx.tx_type in INCOME_TYPES
        )
        total_dividends_brl += dividends_brl

        if asset.asset_class == "renda_fixa":
            qty, cost_brl, current_val_brl = calculate_fixed_income_position(
                asset=asset,
                transactions=asset.transactions,
                cdi_annual=cdi_annual,
                ipca_annual=ipca_annual,
                rates=rates,
            )
            avg_price_native = (cost_brl / qty) if qty > 1e-9 else 1.0
            current_price_native = (current_val_brl / qty) if qty > 1e-9 else 1.0
            price_source = "calculated"
        else:
            qty = 0.0
            cost_native = 0.0
            cost_brl = 0.0
            ordered_txs = sorted(
                asset.transactions,
                key=lambda t: (
                    t.trade_date,
                    0 if t.tx_type == "buy" else 1 if t.tx_type in ("split", "bonus") else 2,
                    t.id,
                ),
            )
            for tx in ordered_txs:
                if tx.tx_type == "buy":
                    qty += tx.quantity
                    tx_cost_native = tx.quantity * tx.unit_price + tx.fees
                    cost_native += tx_cost_native
                    cost_brl += tx_cost_native * tx.fx_rate
                elif tx.tx_type == "split" and qty > 1e-9 and tx.quantity > 0:
                    # Stock split / reverse split: multiplies share count; total cost basis stays unchanged
                    qty *= tx.quantity
                elif tx.tx_type == "bonus" and tx.quantity > 0:
                    # Share bonus: increases share count and adds company-attributed unit cost (IRPF rule)
                    qty += tx.quantity
                    bonus_cost_native = tx.quantity * max(0.0, tx.unit_price)
                    cost_native += bonus_cost_native
                    cost_brl += bonus_cost_native * tx.fx_rate
                elif tx.tx_type == "sell" and qty > 1e-9:
                    sold = min(tx.quantity, qty)
                    ratio = sold / qty
                    cost_native -= cost_native * ratio
                    cost_brl -= cost_brl * ratio
                    qty = max(0.0, qty - sold)

            avg_price_native = (cost_native / qty) if qty > 1e-9 else 0.0
            current_price_native = (
                float(asset.last_price)
                if asset.last_price is not None and asset.last_price > 0
                else avg_price_native
            )
            fx_now = usd_brl if asset.currency == "USD" else 1.0
            current_val_brl = qty * current_price_native * fx_now
            price_source = asset.price_source

        pnl_brl = current_val_brl - cost_brl
        pnl_pct = _pct(pnl_brl, cost_brl)
        realized_brl, invested_brl = realized_and_invested(asset, cost_brl)

        class_target_obj = targets_map.get(asset.asset_class)
        class_target_pct = float(class_target_obj.target_pct) if class_target_obj else 0.0
        score_sum = class_score_sums.get(asset.asset_class, 0.0)
        score = max(0.0, float(asset.target_score or 0.0))
        target_weight_pct = (class_target_pct * (score / score_sum)) if score_sum > 0 and asset.id not in closed_ids else 0.0

        total_value_brl += current_val_brl
        total_cost_brl += cost_brl
        total_realized_brl += realized_brl
        total_invested_brl += invested_brl
        if asset.currency == "USD":
            usd_value_brl += current_val_brl

        raw_positions.append(
            {
                "asset": asset,
                "quantity": qty,
                "avg_price_native": avg_price_native,
                "current_price_native": current_price_native,
                "price_source": price_source,
                "cost_basis_brl": cost_brl,
                "current_value_brl": current_val_brl,
                "pnl_brl": pnl_brl,
                "pnl_pct": pnl_pct,
                "dividends_brl": dividends_brl,
                "realized_brl": realized_brl,
                "invested_brl": invested_brl,
                "result_brl": pnl_brl + realized_brl + dividends_brl,
                "target_weight_pct": target_weight_pct,
            }
        )

    holdings: list[HoldingPosition] = []
    class_acc: dict[str, dict] = {
        code: {
            "current_value_brl": 0.0,
            "cost_basis_brl": 0.0,
            "dividends_brl": 0.0,
            "realized_brl": 0.0,
            "invested_brl": 0.0,
            "asset_count": 0,
        }
        for code in ASSET_CLASSES
    }

    for pos in raw_positions:
        asset: Asset = pos["asset"]
        cur_w = (pos["current_value_brl"] / total_value_brl * 100.0) if total_value_brl > 1e-9 else 0.0
        target_w = pos["target_weight_pct"]

        if asset.asset_class in class_acc:
            for key in ("current_value_brl", "cost_basis_brl", "dividends_brl", "realized_brl", "invested_brl"):
                class_acc[asset.asset_class][key] += pos[key]
            class_acc[asset.asset_class]["asset_count"] += 1

        holdings.append(
            HoldingPosition(
                asset_id=asset.id,
                ticker=asset.ticker,
                name=asset.name,
                asset_class=asset.asset_class,
                asset_class_label=ASSET_CLASSES.get(asset.asset_class, {}).get("label", asset.asset_class),
                currency=asset.currency,
                sector=asset.sector,
                target_score=asset.target_score,
                thesis_notes=asset.thesis_notes,
                rf_indexer=asset.rf_indexer,
                rf_rate=asset.rf_rate,
                rf_maturity_date=asset.rf_maturity_date,
                rf_tax=asset.rf_tax,
                is_closed=asset.id in closed_ids,
                quantity=round(pos["quantity"], 8),
                avg_price_native=round(pos["avg_price_native"], 6),
                current_price_native=round(pos["current_price_native"], 6),
                price_source=pos["price_source"],
                price_updated_at=asset.price_updated_at,
                cost_basis_brl=round(pos["cost_basis_brl"], 2),
                current_value_brl=round(pos["current_value_brl"], 2),
                pnl_brl=round(pos["pnl_brl"], 2),
                pnl_pct=round(pos["pnl_pct"], 2),
                dividends_brl=round(pos["dividends_brl"], 2),
                realized_brl=round(pos["realized_brl"], 2),
                invested_brl=round(pos["invested_brl"], 2),
                result_brl=round(pos["result_brl"], 2),
                result_pct=round(_pct(pos["result_brl"], pos["invested_brl"]), 2),
                current_weight_pct=round(cur_w, 2),
                target_weight_pct=round(target_w, 2),
                weight_diff_pct=round(cur_w - target_w, 2),
            )
        )

    holdings.sort(key=lambda h: h.current_value_brl, reverse=True)

    by_class: list[ClassBreakdownItem] = []
    for code, target_row in targets_map.items():
        stats = class_acc[code]
        val = stats["current_value_brl"]
        cost = stats["cost_basis_brl"]
        pnl = val - cost
        result = pnl + stats["realized_brl"] + stats["dividends_brl"]
        cur_w = (val / total_value_brl * 100.0) if total_value_brl > 1e-9 else 0.0
        by_class.append(
            ClassBreakdownItem(
                asset_class=code,
                label=target_row.label,
                color=target_row.color,
                current_value_brl=round(val, 2),
                cost_basis_brl=round(cost, 2),
                pnl_brl=round(pnl, 2),
                pnl_pct=round(_pct(pnl, cost), 2),
                dividends_brl=round(stats["dividends_brl"], 2),
                realized_brl=round(stats["realized_brl"], 2),
                result_brl=round(result, 2),
                result_pct=round(_pct(result, stats["invested_brl"]), 2),
                current_weight_pct=round(cur_w, 2),
                target_pct=round(float(target_row.target_pct), 2),
                diff_pct=round(cur_w - float(target_row.target_pct), 2),
                asset_count=stats["asset_count"],
            )
        )

    total_pnl_brl = total_value_brl - total_cost_brl
    total_result_brl = total_pnl_brl + total_realized_brl + total_dividends_brl
    usd_exp = (usd_value_brl / total_value_brl * 100.0) if total_value_brl > 1e-9 else 0.0

    return PortfolioSummaryOut(
        total_value_brl=round(total_value_brl, 2),
        total_cost_brl=round(total_cost_brl, 2),
        total_pnl_brl=round(total_pnl_brl, 2),
        total_pnl_pct=round(_pct(total_pnl_brl, total_cost_brl), 2),
        total_dividends_brl=round(total_dividends_brl, 2),
        total_realized_brl=round(total_realized_brl, 2),
        total_invested_brl=round(total_invested_brl, 2),
        total_result_brl=round(total_result_brl, 2),
        total_result_pct=round(_pct(total_result_brl, total_invested_brl), 2),
        usd_exposure_pct=round(usd_exp, 2),
        brl_exposure_pct=round(100.0 - usd_exp if total_value_brl > 1e-9 else 0.0, 2),
        asset_count=len(holdings),
        indicators=MarketIndicatorsOut(
            usd_brl=round(usd_brl, 4),
            cdi_annual=round(cdi_annual, 2),
            ipca_annual=round(ipca_annual, 2),
            sources=ind_sources,
            updated_at=ind_updated,
        ),
        by_class=by_class,
        holdings=holdings,
    )
