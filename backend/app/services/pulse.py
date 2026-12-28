"""How the portfolio moved lately: the last session of each asset and its line of the last months."""

from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.models import Asset, HistoricalPrice
from app.schemas import AssetPulseOut, PulseOut
from app.services.market_data import infer_yahoo_symbol
from app.services.portfolio import build_portfolio_summary

LINE_DAYS = 90
LINE_POINTS = 30
SAME_SESSION_DAYS = 3  # B3, the US and crypto close on different days around weekends and holidays


def _thin(closes: list[float]) -> list[float]:
    """At most LINE_POINTS closes, evenly spaced, always with the first and the last one."""
    if len(closes) <= LINE_POINTS:
        return closes
    step = (len(closes) - 1) / (LINE_POINTS - 1)
    return [closes[round(i * step)] for i in range(LINE_POINTS)]


def build_pulse(db: Session, today: date | None = None) -> PulseOut:
    today = today or date.today()
    summary = build_portfolio_summary(db)
    total_value = summary.total_value_brl
    held = {h.asset_id: h for h in summary.holdings if h.quantity > 0 and h.asset_class != "renda_fixa"}
    symbols = {
        a.id: a.yahoo_symbol or infer_yahoo_symbol(a.ticker, a.asset_class, a.currency) or ""
        for a in db.query(Asset).filter(Asset.id.in_(held)).all()
    }
    history: dict[str, list[tuple[date, float]]] = {}
    rows = (
        db.query(HistoricalPrice.symbol, HistoricalPrice.price_date, HistoricalPrice.close_price)
        .filter(HistoricalPrice.symbol.in_(set(symbols.values())), HistoricalPrice.price_date >= today - timedelta(days=LINE_DAYS))
        .order_by(HistoricalPrice.price_date)
    )
    for symbol, day, close in rows:
        if close > 0:
            history.setdefault(symbol, []).append((day, close))

    assets = []
    for asset_id, holding in held.items():
        closes = history.get(symbols.get(asset_id, ""), [])
        if len(closes) < 2:
            continue
        (_, before), (day, last) = closes[-2:]
        assets.append(AssetPulseOut(
            asset_id=asset_id, ticker=holding.ticker, day=day, change_pct=round((last / before - 1.0) * 100.0, 2),
            line=_thin([round(close, 4) for _, close in closes]), line_change_pct=round((last / closes[0][1] - 1.0) * 100.0, 2),
        ))
    last_day = max((a.day for a in assets), default=None)
    recent = [a for a in assets if last_day and (last_day - a.day).days <= SAME_SESSION_DAYS]
    # What the day added to the value of now
    effect = sum(held[a.asset_id].current_value_brl * (1.0 - 1.0 / (1.0 + a.change_pct / 100.0)) for a in recent if a.change_pct > -100.0)
    before = total_value - effect
    return PulseOut(
        day=last_day, assets=assets,
        effect_brl=round(effect, 2) if recent else None,
        effect_pct=round(effect / before * 100.0, 2) if recent and before > 0 else None,
    )
