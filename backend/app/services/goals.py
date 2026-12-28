"""Savings goals: how far, how much per month is missing and whether the current pace is enough.

Everything is in today's money. The return is what the user expects above inflation, so neither the target nor the monthly
amount has to guess future prices; the monthly amount is meant to be raised with inflation.
"""

from datetime import date
import math

from sqlalchemy.orm import Session, selectinload

from app.models import Asset, Goal, GoalAsset
from app.schemas import GoalAssetOut, GoalIn, GoalOut, GoalsOut, PortfolioSummaryOut
from app.services.fiscal import INCOME_TYPES, income_net_brl
from app.services.portfolio import build_portfolio_summary

PACE_MONTHS = 6
MAX_MONTHS = 1200
PACE_TOLERANCE = 0.95  # a rounding of the monthly amount does not put a goal behind


class GoalError(ValueError):
    """The goal cannot be saved as asked."""


def months_until(today: date, target: date) -> int:
    """Whole months left; the current one counts when the target day is still ahead."""
    months = (target.year - today.year) * 12 + target.month - today.month - (target.day < today.day)
    return max(0, months)


def monthly_needed(saved: float, target: float, months: int, annual_return: float) -> float:
    """Amount at the end of each month that takes ``saved`` to ``target``."""
    if saved >= target:
        return 0.0
    if months == 0:
        return target - saved
    rate = (1.0 + annual_return) ** (1.0 / 12.0) - 1.0
    growth = (1.0 + rate) ** months
    missing = target - saved * growth
    if missing <= 0:
        return 0.0
    return missing / months if rate == 0 else missing * rate / (growth - 1.0)


def months_at_pace(saved: float, target: float, monthly: float, annual_return: float) -> int | None:
    """Months until the target with a fixed monthly amount; None when it is never reached."""
    if saved >= target:
        return 0
    rate = (1.0 + annual_return) ** (1.0 / 12.0) - 1.0
    if rate == 0:
        months = (target - saved) / monthly if monthly > 0 else math.inf
    else:
        # target = saved * g + monthly * (g - 1) / rate, solved for g
        base = saved + monthly / rate
        months = math.log((target + monthly / rate) / base) / math.log(1.0 + rate) if base > 0 else math.inf
    return math.ceil(months - 1e-9) if 0 <= months <= MAX_MONTHS else None


def _month_ahead(day: date, months: int) -> date:
    index = day.year * 12 + day.month - 1 + months
    return date(index // 12, index % 12 + 1, 1)


def _new_money_per_month(assets: list[Asset], today: date) -> float:
    """Purchases minus sales and income of the last months: income is already part of the expected return."""
    transactions = [t for a in assets for t in a.transactions if t.trade_date <= today]
    first = min((t.trade_date for t in transactions if t.tx_type == "buy"), default=None)
    if first is None:
        return 0.0
    months = min(PACE_MONTHS, max(1, months_until(first, today) + 1))
    index = today.year * 12 + today.month - 1 - months
    start = date(index // 12, index % 12 + 1, min(today.day, 28))
    total = 0.0
    for t in transactions:
        if t.trade_date <= start:
            continue
        amount = t.quantity * t.unit_price
        if t.tx_type == "buy":
            total += (amount + t.fees) * t.fx_rate
        elif t.tx_type == "sell":
            total -= (amount - t.fees) * t.fx_rate
        elif t.tx_type in INCOME_TYPES:
            total -= income_net_brl(t)
    return total / months


def list_goals(db: Session, summary: PortfolioSummaryOut | None = None, today: date | None = None) -> GoalsOut:
    today = today or date.today()
    summary = summary or build_portfolio_summary(db)
    values = {h.asset_id: h.current_value_brl for h in summary.holdings}
    assets = {a.id: a for a in db.query(Asset).options(selectinload(Asset.transactions)).all()}
    goals = [_goal_out(goal, assets, values, today) for goal in db.query(Goal).order_by(Goal.target_date, Goal.id).all()]
    return GoalsOut(goals=goals, monthly_needed_brl=round(sum(g.monthly_needed_brl for g in goals if g.status != "vencida"), 2))


def _goal_out(goal: Goal, assets: dict[int, Asset], values: dict[int, float], today: date) -> GoalOut:
    linked = sorted((assets[link.asset_id] for link in goal.links if link.asset_id in assets), key=lambda a: a.ticker)
    saved = goal.outside_brl + sum(values.get(a.id, 0.0) for a in linked)
    annual_return = goal.real_return_pct / 100.0
    months = months_until(today, goal.target_date)
    needed = monthly_needed(saved, goal.target_brl, months, annual_return)
    pace = _new_money_per_month(linked, today)
    left = months_at_pace(saved, goal.target_brl, pace, annual_return)

    if saved >= goal.target_brl:
        status = "alcancada"
    elif goal.target_date < today:
        status = "vencida"
    else:
        status = "no_ritmo" if pace >= needed * PACE_TOLERANCE else "abaixo"
    return GoalOut(
        id=goal.id, name=goal.name, target_brl=goal.target_brl, target_date=goal.target_date, real_return_pct=goal.real_return_pct,
        outside_brl=goal.outside_brl, assets=[GoalAssetOut(asset_id=a.id, ticker=a.ticker, value_brl=round(values.get(a.id, 0.0), 2)) for a in linked],
        saved_brl=round(saved, 2), progress_pct=round(min(100.0, saved / goal.target_brl * 100.0), 1), months_left=months,
        monthly_needed_brl=round(needed, 2), monthly_pace_brl=round(pace, 2),
        expected_on=_month_ahead(today, left) if left else None, status=status,  # type: ignore[arg-type]
    )


def save_goal(db: Session, payload: GoalIn, goal: Goal | None = None) -> Goal:
    if payload.target_date <= date.today() and (goal is None or payload.target_date != goal.target_date):
        raise GoalError("O prazo precisa ser uma data futura.")
    asset_ids = set(payload.asset_ids)
    if db.query(Asset).filter(Asset.id.in_(asset_ids)).count() != len(asset_ids):
        raise GoalError("Um dos ativos não existe mais. Atualize a tela.")
    # One goal per asset: the same money cannot count twice
    taken = db.query(GoalAsset).filter(GoalAsset.asset_id.in_(asset_ids))
    if goal is not None:
        taken = taken.filter(GoalAsset.goal_id != goal.id)
    if (link := taken.first()) is not None:
        raise GoalError(f"{db.get(Asset, link.asset_id).ticker} já está na meta {db.get(Goal, link.goal_id).name}.")

    if goal is None:
        goal = Goal()
        db.add(goal)
    for key, value in payload.model_dump(exclude={"asset_ids"}).items():
        setattr(goal, key, value)
    kept = {link.asset_id: link for link in goal.links}
    goal.links = [kept.get(i) or GoalAsset(asset_id=i) for i in sorted(asset_ids)]
    db.commit()
    return goal
