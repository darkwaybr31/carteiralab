from datetime import date, timedelta
from app.schemas import OpenBBHistoryPoint
from app.services.technical import (
    compute_technical_series,
    compute_technical_summary,
    generate_synthetic_ohlcv,
)


def _make_points(closes: list[float], volumes: list[float | None] | None = None) -> list[OpenBBHistoryPoint]:
    start = date(2026, 1, 2)
    pts: list[OpenBBHistoryPoint] = []
    for i, c in enumerate(closes):
        v = volumes[i] if volumes is not None else 100_000.0
        pts.append(
            OpenBBHistoryPoint(
                date=(start + timedelta(days=i)).isoformat(),
                open=c,
                high=c,
                low=c,
                close=c,
                volume=v,
            )
        )
    return pts


def test_rsi_flat_series_is_neutral_50_and_signal_is_neutro():
    pts = _make_points([25.0] * 30)
    tech = compute_technical_series(pts)
    summary = compute_technical_summary(pts, tech)

    assert tech[-1].rsi14 == 50.0
    assert tech[-1].atr14 == 0.0
    assert summary is not None
    assert summary.signal == "neutro"
    assert summary.trend == "Consolidação Lateral"


def test_rsi_monotone_up_and_down_extremes():
    up_pts = _make_points([10.0 + i * 0.5 for i in range(25)])
    dn_pts = _make_points([50.0 - i * 0.5 for i in range(25)])

    assert compute_technical_series(up_pts)[-1].rsi14 == 100.0
    assert compute_technical_series(dn_pts)[-1].rsi14 == 0.0


def test_short_history_edge_cases():
    assert compute_technical_series([]) == []
    assert compute_technical_summary([], []) is None

    pts_5 = _make_points([10.0, 10.5, 11.0, 10.8, 11.2])
    tech_5 = compute_technical_series(pts_5)
    assert len(tech_5) == 5
    assert all(t.rsi14 is None for t in tech_5)
    assert all(t.sma20 is None for t in tech_5)
    assert all(t.ema200 is None for t in tech_5)
    assert all(t.macd is None for t in tech_5)
    summary = compute_technical_summary(pts_5, tech_5)
    assert summary is not None
    assert summary.pivot is not None


def test_vwap_returns_none_when_volume_is_zero_or_missing():
    pts_zero = _make_points([10.0 + i * 0.1 for i in range(25)], volumes=[0.0] * 25)
    tech_zero = compute_technical_series(pts_zero)
    assert all(t.vwap is None for t in tech_zero)

    pts_none = _make_points([10.0 + i * 0.1 for i in range(25)], volumes=[None] * 25)
    tech_none = compute_technical_series(pts_none)
    assert all(t.vwap is None for t in tech_none)


def test_synthetic_ohlcv_crypto_includes_weekends_and_equity_skips_weekends():
    btc = generate_synthetic_ohlcv("BTC-USD", anchor_price=95000.0, days=60, interval="1d")
    weg = generate_synthetic_ohlcv("WEGE3.SA", anchor_price=52.4, days=60, interval="1d")

    btc_weekends = sum(1 for p in btc if date.fromisoformat(p.date).weekday() >= 5)
    weg_weekends = sum(1 for p in weg if date.fromisoformat(p.date).weekday() >= 5)

    assert btc_weekends >= 14
    assert weg_weekends == 0
    assert abs(btc[-1].close - 95000.0) < 0.05
    assert abs(weg[-1].close - 52.4) < 0.05
