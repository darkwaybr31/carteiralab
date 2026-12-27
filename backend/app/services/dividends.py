import calendar
from datetime import date, timedelta
from sqlalchemy.orm import Session, joinedload

from app.models import ASSET_CLASSES, Asset, Transaction
from app.schemas import (
    AssetDividendItem,
    DividendsSummaryResponse,
    MonthlyDividendItem,
    ProjectedDividendMonth,
    UpcomingDividendEvent,
)
from app.services.balance import apply_to_quantity, factor_between, replay_key, share_adjustments
from app.services.fiscal import INCOME_TYPES, income_net_brl
from app.services.portfolio import build_portfolio_summary
from app.services.screener import SCREENER_UNIVERSE


def _add_months(d: date, months: int) -> date:
    m = d.month - 1 + months
    y = d.year + m // 12
    mo = m % 12 + 1
    last_day = calendar.monthrange(y, mo)[1]
    return date(y, mo, min(d.day, last_day))


def _months_held(asset: Asset, today: date) -> int:
    first = min((t.trade_date for t in asset.transactions if t.tx_type == "buy"), default=today)
    return (today.year - first.year) * 12 + today.month - first.month


def _shares_in_todays_units(asset: Asset, paid_on: date, today: date) -> float:
    """Shares held when the income was paid, multiplied by the splits and bonuses that came later."""
    if asset.asset_class == "renda_fixa":
        return 0.0
    held = 0.0
    for tx in sorted(asset.transactions, key=lambda t: (*replay_key(t), t.id or 0)):
        if tx.trade_date > paid_on:
            break
        # A sale on the payment day does not change the entitlement
        if tx.trade_date < paid_on or tx.tx_type != "sell":
            held = apply_to_quantity(held, tx.tx_type, tx.quantity)
    return held * factor_between(share_adjustments(asset, today), paid_on, today)


def _build_dividend_snowball_projection(
    summary,
    asset_buckets: dict[int, dict],
    tx_months_by_asset: dict[int, set[int]],
    today: date,
) -> tuple[float, list[ProjectedDividendMonth], list[UpcomingDividendEvent]]:
    """Project next 12 months of passive income (Snowball) and upcoming Data-Com/Pay events."""
    catalog_by_ticker = {r["ticker"].upper(): r for r in SCREENER_UNIVERSE}
    usd_brl = summary.indicators.usd_brl

    # Next 12 calendar months starting next month (or current month + 11)
    future_ym_dates = [_add_months(date(today.year, today.month, 1), i) for i in range(1, 13)]
    proj_buckets: dict[str, dict[str, float]] = {
        d.strftime("%Y-%m"): {"total_brl": 0.0, "acoes_br": 0.0, "fiis": 0.0, "internacional": 0.0}
        for d in future_ym_dates
    }
    upcoming: list[UpcomingDividendEvent] = []

    for h in summary.holdings:
        if h.quantity <= 1e-9 or h.asset_class not in ("acoes_br", "fiis", "internacional"):
            continue

        hist = asset_buckets.get(h.asset_id)
        cat = catalog_by_ticker.get(h.ticker.upper())
        basis = "historico"
        annual_brl = 0.0

        if hist and hist["current_12m_brl"] > 0:
            annual_brl = hist["current_12m_brl"]
            if h.asset_class == "fiis" and hist["months_held"] < 12:
                # FIIs pay every month: a short history covers only part of the year
                annual_brl *= 12.0 / max(1, len(tx_months_by_asset.get(h.asset_id, ())))
            basis = "historico"
        elif cat and (cat.get("dpa_12m") or 0) > 0:
            fx = usd_brl if h.currency == "USD" else 1.0
            annual_brl = float(cat["dpa_12m"]) * h.quantity * fx
            basis = "catalogo"

        if annual_brl <= 0.01:
            continue

        # Determine payout calendar months
        if h.asset_class == "fiis":
            pay_months = set(range(1, 13))
            pay_day = hist["last_date"].day if hist else 15
        else:
            observed_months = tx_months_by_asset.get(h.asset_id, set())
            if len(observed_months) >= 2:
                pay_months = observed_months
            else:
                pay_months = {3, 6, 9, 12}
            pay_day = hist["last_date"].day if hist else 20

        pay_day = max(5, min(26, pay_day))
        per_payout = annual_brl / max(1, len(pay_months))

        added_upcoming = 0
        for m_first in future_ym_dates:
            if m_first.month not in pay_months:
                continue
            ym = m_first.strftime("%Y-%m")
            proj_buckets[ym]["total_brl"] += per_payout
            proj_buckets[ym][h.asset_class] += per_payout

            if added_upcoming < 2:
                last_d = calendar.monthrange(m_first.year, m_first.month)[1]
                pay_d = date(m_first.year, m_first.month, min(pay_day, last_d))
                ex_d = pay_d - timedelta(days=10)
                if ex_d.weekday() == 5:
                    ex_d -= timedelta(days=1)
                elif ex_d.weekday() == 6:
                    ex_d -= timedelta(days=2)
                upcoming.append(
                    UpcomingDividendEvent(
                        ticker=h.ticker,
                        name=h.name,
                        asset_class=h.asset_class,
                        estimated_ex_date=ex_d.isoformat(),
                        estimated_pay_date=pay_d.isoformat(),
                        estimated_amount_brl=round(per_payout, 2),
                        basis=basis,  # type: ignore[arg-type]
                    )
                )
                added_upcoming += 1

    projected_months: list[ProjectedDividendMonth] = []
    running_cum = 0.0
    for d in future_ym_dates:
        ym = d.strftime("%Y-%m")
        vals = proj_buckets[ym]
        running_cum += vals["total_brl"]
        projected_months.append(
            ProjectedDividendMonth(
                month=ym,
                total_brl=round(vals["total_brl"], 2),
                acoes_br=round(vals["acoes_br"], 2),
                fiis=round(vals["fiis"], 2),
                internacional=round(vals["internacional"], 2),
                cumulative_brl=round(running_cum, 2),
            )
        )

    upcoming.sort(key=lambda e: (e.estimated_pay_date, -e.estimated_amount_brl))
    return round(running_cum, 2), projected_months, upcoming[:10]


def build_dividends_summary(db: Session) -> DividendsSummaryResponse:
    summary = build_portfolio_summary(db)
    holdings_by_id = {h.asset_id: h for h in summary.holdings}

    div_txs = (
        db.query(Transaction)
        .options(joinedload(Transaction.asset).selectinload(Asset.transactions))
        .filter(Transaction.tx_type.in_(INCOME_TYPES))
        .order_by(Transaction.trade_date.asc(), Transaction.id.asc())
        .all()
    )

    today = date.today()
    cutoff_12m = today - timedelta(days=365)

    total_received = 0.0
    last_12m_total = 0.0

    month_buckets: dict[str, dict[str, float]] = {}
    asset_buckets: dict[int, dict] = {}
    tx_months_by_asset: dict[int, set[int]] = {}

    for tx in div_txs:
        amount_brl = income_net_brl(tx)
        total_received += amount_brl
        in_12m = tx.trade_date >= cutoff_12m
        if in_12m:
            last_12m_total += amount_brl
            tx_months_by_asset.setdefault(tx.asset_id, set()).add(tx.trade_date.month)

        ym = tx.trade_date.strftime("%Y-%m")
        if ym not in month_buckets:
            month_buckets[ym] = {
                "total_brl": 0.0,
                "acoes_br": 0.0,
                "fiis": 0.0,
                "internacional": 0.0,
                "renda_fixa": 0.0,
                "cripto": 0.0,
            }
        month_buckets[ym]["total_brl"] += amount_brl
        if tx.asset.asset_class in month_buckets[ym]:
            month_buckets[ym][tx.asset.asset_class] += amount_brl

        if tx.asset_id not in asset_buckets:
            asset_buckets[tx.asset_id] = {
                "asset": tx.asset,
                "total_brl": 0.0,
                "last_12m_brl": 0.0,
                "current_12m_brl": 0.0,  # what today's position would have received in the last 12 months
                "months_held": _months_held(tx.asset, today),
                "count": 0,
                "last_date": tx.trade_date,
            }
        bucket = asset_buckets[tx.asset_id]
        bucket["total_brl"] += amount_brl
        if in_12m:
            bucket["last_12m_brl"] += amount_brl
            holding = holdings_by_id.get(tx.asset_id)
            if holding is not None and holding.quantity > 1e-9:
                shares = _shares_in_todays_units(tx.asset, tx.trade_date, today) or tx.quantity
                bucket["current_12m_brl"] += amount_brl / shares * holding.quantity
        bucket["count"] += 1
        if tx.trade_date > bucket["last_date"]:
            bucket["last_date"] = tx.trade_date

    by_month = [
        MonthlyDividendItem(
            month=ym,
            total_brl=round(vals["total_brl"], 2),
            acoes_br=round(vals["acoes_br"], 2),
            fiis=round(vals["fiis"], 2),
            internacional=round(vals["internacional"], 2),
            renda_fixa=round(vals["renda_fixa"], 2),
            cripto=round(vals["cripto"], 2),
        )
        for ym, vals in sorted(month_buckets.items())
    ]

    by_asset: list[AssetDividendItem] = []
    for asset_id, b in asset_buckets.items():
        asset = b["asset"]
        holding = holdings_by_id.get(asset_id)
        cost_brl = holding.cost_basis_brl if holding else 0.0
        cur_brl = holding.current_value_brl if holding else 0.0
        yoc = (b["current_12m_brl"] / cost_brl * 100.0) if cost_brl > 1e-6 else 0.0
        dy = (b["current_12m_brl"] / cur_brl * 100.0) if cur_brl > 1e-6 else 0.0
        share = (b["total_brl"] / total_received * 100.0) if total_received > 1e-6 else 0.0

        by_asset.append(
            AssetDividendItem(
                asset_id=asset_id,
                ticker=asset.ticker,
                name=asset.name,
                asset_class=asset.asset_class,
                asset_class_label=ASSET_CLASSES.get(asset.asset_class, {}).get("label", asset.asset_class),
                total_brl=round(b["total_brl"], 2),
                last_12m_brl=round(b["last_12m_brl"], 2),
                payment_count=b["count"],
                yield_on_cost_pct=round(yoc, 2),
                current_yield_pct=round(dy, 2),
                share_of_total_pct=round(share, 2),
                last_payment_date=b["last_date"].isoformat(),
            )
        )

    by_asset.sort(key=lambda x: x.total_brl, reverse=True)

    current_12m_total = sum(b["current_12m_brl"] for b in asset_buckets.values())
    portfolio_yoc = (current_12m_total / summary.total_cost_brl * 100.0) if summary.total_cost_brl > 1e-6 else 0.0
    portfolio_dy = (current_12m_total / summary.total_value_brl * 100.0) if summary.total_value_brl > 1e-6 else 0.0
    top = by_asset[0] if by_asset else None

    projected_12m, projected_months, upcoming_events = _build_dividend_snowball_projection(
        summary=summary,
        asset_buckets=asset_buckets,
        tx_months_by_asset=tx_months_by_asset,
        today=today,
    )

    return DividendsSummaryResponse(
        total_received_brl=round(total_received, 2),
        last_12m_brl=round(last_12m_total, 2),
        monthly_avg_12m_brl=round(last_12m_total / 12.0, 2),
        portfolio_yoc_pct=round(portfolio_yoc, 2),
        portfolio_dy_pct=round(portfolio_dy, 2),
        payment_count=len(div_txs),
        top_payer_ticker=top.ticker if top else None,
        top_payer_brl=top.total_brl if top else 0.0,
        by_month=by_month,
        by_asset=by_asset,
        projected_12m_brl=projected_12m,
        projected_monthly_avg_brl=round(projected_12m / 12.0, 2),
        projected_by_month=projected_months,
        upcoming_events=upcoming_events,
    )
