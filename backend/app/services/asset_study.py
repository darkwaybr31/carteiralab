"""Fundamentals of one asset, each figure placed among the same kind of asset on the exchange."""

from bisect import bisect_left, bisect_right

from sqlalchemy.orm import Session

from app.models import Asset
from app.schemas import AssetStudyOut, StudyIndicatorOut, StudyPeersOut
from app.services.cvm_quarterly import list_quarters
from app.services.fundamentals import CATALOG_SOURCE, Fundamentals
from app.services.market_screener import market_table
from app.services.screener import SCREENER_UNIVERSE

# Below this an asset is hardly traded, and its price says little about its value
PEER_LIQUIDITY = {"acoes_br": 1_000_000.0, "fiis": 100_000.0}
PEER_KINDS = {"acoes_br": ("acao", "unit"), "fiis": ("fii", "fiagro")}
MIN_PEERS = 20

# (field, label, unit, which side is better)
COMPANY = (
    ("pe_ratio", "P/L", "x", "low"),
    ("pb_ratio", "P/VP", "x", "low"),
    ("ev_ebitda", "EV/EBITDA", "x", "low"),
    ("dividend_yield_pct", "Dividend yield", "%", "high"),
    ("roe_pct", "ROE", "%", "high"),
    ("net_margin_pct", "Margem líquida", "%", "high"),
    ("debt_ebitda", "Dívida líquida / EBITDA", "x", "low"),
    ("roic_pct", "ROIC", "%", "high"),
    ("ebitda_margin_pct", "Margem EBITDA", "%", "high"),
    ("payout_pct", "Parte do lucro distribuída", "%", None),
    ("current_liquidity", "Liquidez corrente", "x", "high"),
    ("revenue_cagr_5y_pct", "Crescimento da receita, 5 anos", "%", "high"),
    ("earnings_cagr_5y_pct", "Crescimento do lucro, 5 anos", "%", "high"),
)
FUND = (
    ("pb_ratio", "P/VP", "x", "low"),
    ("dividend_yield_pct", "Dividend yield", "%", "high"),
    ("vacancy_pct", "Vacância", "%", "low"),
    ("admin_fee_pct", "Taxa de administração", "%", "low"),
    ("properties_count", "Imóveis ou títulos", "", None),
)
MULTIPLES = ("pe_ratio", "pb_ratio", "ev_ebitda")  # of a loss, they say nothing about being cheap
PER_CATALOG = ("roic_pct", "current_liquidity", "revenue_cagr_5y_pct", "earnings_cagr_5y_pct", "admin_fee_pct", "properties_count")


def _quantile(ordered: list[float], q: float) -> float:
    at = (len(ordered) - 1) * q
    low = int(at)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (at - low)


def compare(value: float, others: list[float], better: str) -> StudyPeersOut | None:
    """Where the value stands. ``better_than_pct`` counts ties as half, so that the middle of the group is 50%."""
    if len(others) < MIN_PEERS:
        return None
    ordered = sorted(others)
    below, up_to = bisect_left(ordered, value), bisect_right(ordered, value)
    share = (below + (up_to - below) / 2.0) / len(ordered) * 100.0
    return StudyPeersOut(
        count=len(ordered),
        low=round(_quantile(ordered, 0.1), 2), first_quarter=round(_quantile(ordered, 0.25), 2), median=round(_quantile(ordered, 0.5), 2),
        third_quarter=round(_quantile(ordered, 0.75), 2), high=round(_quantile(ordered, 0.9), 2),
        better_than_pct=round(share if better == "high" else 100.0 - share),
    )


def build_asset_study(db: Session, ticker: str) -> AssetStudyOut:
    code = ticker.strip().upper()
    book = Fundamentals(db)
    asset = db.query(Asset).filter(Asset.ticker == code).first()
    catalog = next((r for r in SCREENER_UNIVERSE if r["ticker"].upper() == code), None)
    # The same code may be another asset in another market: BTC is a crypto here and an ETF in the US
    if catalog and asset and asset.asset_class != catalog["asset_class"]:
        catalog = None
    listed = next((r for r in market_table(db) if r.exchange == "B3" and r.ticker == code), None)
    row = book.row_for(code, catalog) if not asset or asset.asset_class in ("acoes_br", "fiis") else catalog
    empty = AssetStudyOut(ticker=code)
    if row is None or row["asset_class"] in ("renda_fixa", "cripto"):
        return empty

    # Held: the price of the portfolio. Otherwise the one of the last session, as in the list of the market
    known = (book.stored_price(row), listed.price if listed else None)
    price = (known[0] or known[1]) if asset else (known[1] or known[0])
    from_catalog = price is None
    price = price or row.get("price")
    if not price:
        return empty
    figures = book.effective(row, float(price))
    cls = figures["asset_class"]
    source = figures["fundamentals_source"]

    peers = [
        r for r in market_table(db)
        if r.exchange == "B3" and r.ticker != code and r.kind in PEER_KINDS.get(cls, ()) and (r.liquidity or 0.0) >= PEER_LIQUIDITY.get(cls, 0.0)
    ]
    indicators: list[StudyIndicatorOut] = []
    for key, label, unit, better in FUND if cls == "fiis" else COMPANY:
        value = figures.get(key)
        if value is None:
            continue
        meaningless = key in MULTIPLES and value <= 0
        others = [v for r in peers if (v := getattr(r, key, None)) is not None and (key not in MULTIPLES or v > 0)]
        indicators.append(StudyIndicatorOut(
            key=key, label=label, unit=unit, value=round(float(value), 2), better=better,
            from_catalog=source == CATALOG_SOURCE or key in PER_CATALOG,
            peers=compare(float(value), others, better) if better and not meaningless else None,
        ))

    growth = figures.get("earnings_cagr_5y_pct")
    return AssetStudyOut(
        ticker=code, asset_class=cls, currency=figures.get("currency") or "BRL", price=round(float(price), 2), price_from_catalog=from_catalog,
        source=source, from_catalog=source == CATALOG_SOURCE, indicators=indicators,
        earnings_per_share=figures.get("lpa"), book_per_share=figures.get("vpa"), dividends_per_share=figures.get("dpa_12m"),
        growth_hint_pct=round(min(25.0, max(-10.0, growth)), 1) if growth is not None else None,
        quarters=list_quarters(db, code) if cls == "acoes_br" else [],
        fund_report=book.fiis.get(code) if cls == "fiis" else None,
        summary=(catalog or {}).get("summary"), strengths=(catalog or {}).get("strengths", []), risks=(catalog or {}).get("risks", []),
    )
