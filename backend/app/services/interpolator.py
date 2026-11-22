# backend/app/services/interpolator.py
import hashlib
import random
from datetime import datetime
from zoneinfo import ZoneInfo
import pandas as pd

US_SESSION_SLOTS = [(9, 30), (10, 30), (11, 30), (12, 30), (13, 30), (14, 30)]
KR_SESSION_SLOTS = [(9, 0), (10, 0), (11, 0), (12, 0), (13, 0), (14, 0)]
U_VOLUME_WEIGHTS = (0.24, 0.16, 0.12, 0.12, 0.15, 0.21)


def _session_timestamps(date_str: str, timezone: str) -> list[int]:
    tz = ZoneInfo(timezone)
    slots = KR_SESSION_SLOTS if timezone == "Asia/Seoul" else US_SESSION_SLOTS
    year, month, day = (int(part) for part in date_str.split("-"))
    return [int(datetime(year, month, day, h, m, tzinfo=tz).timestamp()) for h, m in slots]


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def interpolate_daily_bar(
    symbol: str,
    date_str: str,
    open_p: float,
    high_p: float,
    low_p: float,
    close_p: float,
    volume: float,
    timezone: str,
) -> list[dict]:
    """Deterministically decompose 1 daily OHLCV bar into 6 hourly session bars with exact OHLCV invariants."""
    o = float(open_p)
    h = max(float(high_p), o, float(close_p))
    l = min(float(low_p), o, float(close_p))
    c = float(close_p)
    v = max(0.0, float(volume))
    timestamps = _session_timestamps(date_str, timezone)

    digest = hashlib.sha256(f"{symbol.upper()}:{date_str}".encode("utf-8")).digest()
    rng = random.Random(int.from_bytes(digest[:8], "big"))

    span = h - l
    if span <= 1e-12:
        return [
            {
                "time": timestamps[i],
                "date": date_str,
                "open": o,
                "high": o,
                "low": o,
                "close": o,
                "volume": v * U_VOLUME_WEIGHTS[i],
            }
            for i in range(6)
        ]

    # Pick deterministic slots for daily extreme placement:
    # Bullish/doji: visit low early (slot 1 or 2), high later (slot 3 or 4).
    # Bearish: visit high early (slot 1 or 2), low later (slot 3 or 4).
    early_slot = rng.choice([1, 2])
    late_slot = rng.choice([3, 4])
    bullish = c >= o
    low_slot = early_slot if bullish else late_slot
    high_slot = late_slot if bullish else early_slot

    # Build 7 boundary prices p[0..6] where p[0] = O and p[6] = C
    anchors: dict[int, float] = {0: o, 6: c}
    # Put closing price near extreme at the chosen extreme slot boundary so candles flow naturally
    anchors[low_slot] = _clamp(l + span * rng.uniform(0.05, 0.22), l, h)
    anchors[high_slot] = _clamp(h - span * rng.uniform(0.05, 0.22), l, h)

    known_indices = sorted(anchors.keys())
    points = [0.0] * 7
    for idx in known_indices:
        points[idx] = anchors[idx]

    for left, right in zip(known_indices[:-1], known_indices[1:]):
        for k in range(left + 1, right):
            t = (k - left) / (right - left)
            interp = points[left] + (points[right] - points[left]) * t
            jitter = rng.uniform(-0.12, 0.12) * span
            points[k] = _clamp(interp + jitter, l, h)

    bars: list[dict] = []
    for i in range(6):
        bo = points[i]
        bc = points[i + 1]
        body_hi = max(bo, bc)
        body_lo = min(bo, bc)

        wick_up = rng.uniform(0.02, 0.15) * span
        wick_dn = rng.uniform(0.02, 0.15) * span
        bh = _clamp(body_hi + wick_up, body_hi, h)
        bl = _clamp(body_lo - wick_dn, l, body_lo)

        if i == high_slot:
            bh = h
        if i == low_slot:
            bl = l

        bars.append(
            {
                "time": timestamps[i],
                "date": date_str,
                "open": round(bo, 6),
                "high": round(bh, 6),
                "low": round(bl, 6),
                "close": round(bc, 6),
                "volume": round(v * U_VOLUME_WEIGHTS[i], 4),
            }
        )

    # Guarantee exact boundary & extreme equality after rounding
    bars[0]["open"] = o
    bars[-1]["close"] = c
    for i in range(1, 6):
        bars[i]["open"] = bars[i - 1]["close"]
    for b in bars:
        b["open"] = _clamp(b["open"], l, h)
        b["close"] = _clamp(b["close"], l, h)
    for b in bars:
        b["high"] = max(b["high"], b["open"], b["close"])
        b["low"] = min(b["low"], b["open"], b["close"])
    bars[high_slot]["high"] = h
    bars[low_slot]["low"] = l
    for b in bars:
        b["high"] = min(b["high"], h)
        b["low"] = max(b["low"], l)
    return bars


def interpolate_daily_df(
    symbol: str,
    daily_df: pd.DataFrame,
    timezone: str,
    source_tag: str = "interpolated",
) -> pd.DataFrame:
    if daily_df is None or daily_df.empty:
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume", "source"])
    ordered_df = daily_df.copy()
    ordered_df["date"] = ordered_df["date"].astype(str)
    ordered_df = (
        ordered_df.drop_duplicates(subset=["date"], keep="last")
        .sort_values("date", ascending=True)
        .reset_index(drop=True)
    )
    rows: list[dict] = []
    for row in ordered_df.itertuples(index=False):
        bar_list = interpolate_daily_bar(
            symbol=symbol,
            date_str=str(row.date),
            open_p=float(row.open),
            high_p=float(row.high),
            low_p=float(row.low),
            close_p=float(row.close),
            volume=float(getattr(row, "volume", 0.0)),
            timezone=timezone,
        )
        for b in bar_list:
            b["source"] = source_tag
            rows.append(b)
    return pd.DataFrame(rows)
