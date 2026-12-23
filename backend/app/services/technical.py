from datetime import date, timedelta
import hashlib
import math
from app.schemas import OpenBBHistoryPoint, TechnicalSummaryOut, TerminalTechnicalPoint


def _sma(values: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    window_sum = sum(values[:period])
    out[period - 1] = round(window_sum / period, 4)
    for i in range(period, len(values)):
        window_sum += values[i] - values[i - period]
        out[i] = round(window_sum / period, 4)
    return out


def _ema(values: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    k = 2.0 / (period + 1.0)
    ema_val = sum(values[:period]) / period
    out[period - 1] = round(ema_val, 4)
    for i in range(period, len(values)):
        ema_val = values[i] * k + ema_val * (1.0 - k)
        out[i] = round(ema_val, 4)
    return out


def _bollinger(values: list[float], period: int = 20, num_std: float = 2.0) -> tuple[list[float | None], list[float | None]]:
    upper: list[float | None] = [None] * len(values)
    lower: list[float | None] = [None] * len(values)
    if len(values) < period:
        return upper, lower
    for i in range(period - 1, len(values)):
        window = values[i - period + 1 : i + 1]
        mean = sum(window) / period
        variance = sum((v - mean) ** 2 for v in window) / period
        std = math.sqrt(variance)
        upper[i] = round(mean + num_std * std, 4)
        lower[i] = round(max(0.0, mean - num_std * std), 4)
    return upper, lower


def _rsi(values: list[float], period: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if len(values) <= period:
        return out
    gains: list[float] = []
    losses: list[float] = []
    for i in range(1, len(values)):
        diff = values[i] - values[i - 1]
        gains.append(max(0.0, diff))
        losses.append(max(0.0, -diff))

    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period

    def calc_rsi(ag: float, al: float) -> float:
        if ag <= 1e-12 and al <= 1e-12:
            return 50.0
        if al <= 1e-12:
            return 100.0
        if ag <= 1e-12:
            return 0.0
        rs = ag / al
        return round(100.0 - (100.0 / (1.0 + rs)), 2)

    out[period] = calc_rsi(avg_gain, avg_loss)
    for i in range(period, len(gains)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        out[i + 1] = calc_rsi(avg_gain, avg_loss)
    return out


def _macd(values: list[float], fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[list[float | None], list[float | None], list[float | None]]:
    n = len(values)
    macd_line: list[float | None] = [None] * n
    signal_line: list[float | None] = [None] * n
    hist_line: list[float | None] = [None] * n

    if n < slow:
        return macd_line, signal_line, hist_line

    ema_fast = _ema(values, fast)
    ema_slow = _ema(values, slow)

    valid_macd_indices: list[int] = []
    valid_macd_vals: list[float] = []
    for i in range(n):
        if ema_fast[i] is not None and ema_slow[i] is not None:
            m = round(ema_fast[i] - ema_slow[i], 4)  # type: ignore[operator]
            macd_line[i] = m
            valid_macd_indices.append(i)
            valid_macd_vals.append(m)

    sig_vals = _ema(valid_macd_vals, signal)
    for idx, sig in zip(valid_macd_indices, sig_vals):
        if sig is not None and macd_line[idx] is not None:
            signal_line[idx] = sig
            hist_line[idx] = round(macd_line[idx] - sig, 4)  # type: ignore[operator]

    return macd_line, signal_line, hist_line


def _vwap(points: list[OpenBBHistoryPoint], window: int = 20) -> list[float | None]:
    """Rolling VWAP over `window` bars using only genuine positive volume."""
    out: list[float | None] = [None] * len(points)
    for i in range(len(points)):
        start = max(0, i - window + 1)
        pv_sum = 0.0
        vol_sum = 0.0
        for j in range(start, i + 1):
            p = points[j]
            v = p.volume if (p.volume is not None and p.volume > 0) else 0.0
            if v <= 0.0:
                continue
            typical = ((p.high if p.high is not None else p.close) + (p.low if p.low is not None else p.close) + p.close) / 3.0
            pv_sum += typical * v
            vol_sum += v
        if vol_sum > 0.0:
            out[i] = round(pv_sum / vol_sum, 4)
    return out


def _atr(points: list[OpenBBHistoryPoint], period: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(points)
    if len(points) <= period:
        return out
    trs: list[float] = []
    for i in range(1, len(points)):
        hi = points[i].high or points[i].close
        lo = points[i].low or points[i].close
        prev_c = points[i - 1].close
        tr = max(hi - lo, abs(hi - prev_c), abs(lo - prev_c))
        trs.append(tr)
    atr_val = sum(trs[:period]) / period
    out[period] = round(atr_val, 4)
    for i in range(period, len(trs)):
        atr_val = (atr_val * (period - 1) + trs[i]) / period
        out[i + 1] = round(atr_val, 4)
    return out


def compute_technical_series(points: list[OpenBBHistoryPoint]) -> list[TerminalTechnicalPoint]:
    closes = [p.close for p in points]
    sma20 = _sma(closes, 20)
    sma50 = _sma(closes, 50)
    ema200 = _ema(closes, 200)
    bb_up, bb_low = _bollinger(closes, 20, 2.0)
    vwap = _vwap(points, 20)
    rsi14 = _rsi(closes, 14)
    atr14 = _atr(points, 14)
    macd_l, macd_s, macd_h = _macd(closes, 12, 26, 9)

    return [
        TerminalTechnicalPoint(
            date=points[i].date,
            sma20=sma20[i],
            sma50=sma50[i],
            ema200=ema200[i],
            bb_upper=bb_up[i],
            bb_lower=bb_low[i],
            vwap=vwap[i],
            rsi14=rsi14[i],
            atr14=atr14[i],
            macd=macd_l[i],
            macd_signal=macd_s[i],
            macd_hist=macd_h[i],
        )
        for i in range(len(points))
    ]


def compute_technical_summary(
    points: list[OpenBBHistoryPoint],
    technicals: list[TerminalTechnicalPoint],
) -> TechnicalSummaryOut | None:
    if not points or not technicals:
        return None
    last_p = points[-1]
    last_t = technicals[-1]
    c = last_p.close

    # Classic Pivot Points over prior closed 20-candle period (excluding current bar when >= 2 bars)
    prev_window = points[-21:-1] if len(points) >= 2 else points
    hi = max((p.high if p.high is not None else p.close) for p in prev_window)
    lo = min((p.low if p.low is not None else p.close) for p in prev_window)
    prev_c = prev_window[-1].close
    pivot = (hi + lo + prev_c) / 3.0
    r1 = 2.0 * pivot - lo
    s1 = 2.0 * pivot - hi

    trend_score = 0
    trend_count = 0
    if last_t.sma20 is not None:
        trend_count += 1
        if c > last_t.sma20 + 1e-9:
            trend_score += 1
        elif c < last_t.sma20 - 1e-9:
            trend_score -= 1
    if last_t.sma50 is not None:
        trend_count += 1
        if c > last_t.sma50 + 1e-9:
            trend_score += 1
        elif c < last_t.sma50 - 1e-9:
            trend_score -= 1
    if last_t.ema200 is not None:
        trend_count += 1
        if c > last_t.ema200 + 1e-9:
            trend_score += 1
        elif c < last_t.ema200 - 1e-9:
            trend_score -= 1
    if last_t.macd_hist is not None:
        trend_count += 1
        if last_t.macd_hist > 1e-9:
            trend_score += 1
        elif last_t.macd_hist < -1e-9:
            trend_score -= 1

    score = trend_score
    # Symmetric RSI momentum modifier (only adjusts when trend is not unanimously maxed out)
    if last_t.rsi14 is not None and not (trend_count >= 3 and abs(trend_score) == trend_count):
        if last_t.rsi14 < 30.0:
            score += 1
        elif last_t.rsi14 > 70.0:
            score -= 1

    if score >= 3:
        signal = "compra_forte"
        trend = "Tendência de Alta Forte"
    elif score >= 1:
        signal = "compra"
        trend = "Viés Altista"
    elif score <= -3:
        signal = "venda_forte"
        trend = "Tendência de Baixa Forte"
    elif score <= -1:
        signal = "venda"
        trend = "Viés Baixista"
    else:
        signal = "neutro"
        trend = "Consolidação Lateral"

    dist_50 = round(((c / last_t.sma50) - 1.0) * 100.0, 2) if last_t.sma50 and last_t.sma50 > 0 else None
    dist_200 = round(((c / last_t.ema200) - 1.0) * 100.0, 2) if last_t.ema200 and last_t.ema200 > 0 else None
    atr_pct = round((last_t.atr14 / c) * 100.0, 2) if last_t.atr14 and c > 0 else None

    return TechnicalSummaryOut(
        signal=signal,  # type: ignore[arg-type]
        trend=trend,
        rsi14=last_t.rsi14,
        atr14=last_t.atr14,
        atr_pct=atr_pct,
        pivot=round(pivot, 2),
        support1=round(s1, 2),
        resistance1=round(r1, 2),
        distance_sma50_pct=dist_50,
        distance_ema200_pct=dist_200,
    )


def generate_synthetic_ohlcv(
    symbol: str,
    anchor_price: float,
    days: int = 180,
    interval: str = "1d",
) -> list[OpenBBHistoryPoint]:
    """
    Generate deterministic, realistic OHLCV candles ending at anchor_price
    so the Bloomberg-style chart always works smoothly even offline.
    """
    sym_up = symbol.upper()
    is_crypto = (
        sym_up.endswith("-USD")
        or "BTC" in sym_up
        or "ETH" in sym_up
        or sym_up in ("SOL", "LINK", "ADA", "XRP")
    )

    end_d = date.today()
    start_d = end_d - timedelta(days=days)
    dates: list[date] = []
    cur = start_d
    while cur <= end_d:
        if interval == "1wk":
            if cur.weekday() == (6 if is_crypto else 4):
                dates.append(cur)
        else:
            if is_crypto or cur.weekday() < 5:
                dates.append(cur)
        cur += timedelta(days=1)
    if not dates:
        dates.append(end_d)
    elif is_crypto and dates[-1] != end_d:
        dates.append(end_d)

    h = int(hashlib.sha256(sym_up.encode("utf-8")).hexdigest()[:8], 16)
    seed_phase = (h % 360) * math.pi / 180.0
    vol = 0.026 if is_crypto else 0.013

    # Build raw path backwards/forwards then rescale to end at anchor_price
    raw_closes: list[float] = []
    val = 100.0
    for i in range(len(dates)):
        drift = 0.00045
        wave = (
            math.sin(i * 0.14 + seed_phase) * vol * 0.75
            + math.cos(i * 0.37 + seed_phase * 1.7) * vol * 0.55
            + math.sin(i * 0.89 + seed_phase * 0.5) * vol * 0.45
        )
        val = max(10.0, val * (1.0 + drift + wave))
        raw_closes.append(val)

    scale = anchor_price / raw_closes[-1] if raw_closes[-1] > 0 else 1.0
    scaled_closes = [c * scale for c in raw_closes]

    points: list[OpenBBHistoryPoint] = []
    prev_close = scaled_closes[0] * 0.996
    for i, (d, close) in enumerate(zip(dates, scaled_closes)):
        op = prev_close * (1.0 + math.sin(i * 1.3 + seed_phase) * (vol * 0.25))
        wick_up = abs(math.cos(i * 0.73 + seed_phase)) * vol * 0.9
        wick_dn = abs(math.sin(i * 0.61 + seed_phase)) * vol * 0.9
        high = max(op, close) * (1.0 + wick_up)
        low = min(op, close) * (1.0 - wick_dn)
        volume = round((1_200_000 + ((h % 900_000))) * (0.6 + abs(math.sin(i * 0.5 + seed_phase))))

        points.append(
            OpenBBHistoryPoint(
                date=d.isoformat(),
                open=round(op, 4),
                high=round(high, 4),
                low=round(max(0.0001, low), 4),
                close=round(close, 4),
                volume=volume,
            )
        )
        prev_close = close

    return points
