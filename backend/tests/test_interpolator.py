import pandas as pd
import pytest
from datetime import datetime
from zoneinfo import ZoneInfo

from app.services.interpolator import interpolate_daily_bar, interpolate_daily_df


@pytest.mark.parametrize(
    "o,h,l,c,v",
    [
        (100.0, 110.0, 95.0, 108.0, 600000.0),   # bullish
        (108.0, 112.0, 94.0, 97.0, 800000.0),    # bearish
        (100.0, 105.0, 95.0, 100.0, 500000.0),   # doji
        (100.0, 100.0, 100.0, 100.0, 0.0),       # flat bar, zero volume
        (17.66, 17.66, 17.66, 17.66, 12345.0),   # 1927-style flat bar
    ],
)
def test_interpolator_preserves_exact_ohlcv_invariants(o, h, l, c, v):
    bars = interpolate_daily_bar("^GSPC", "2008-09-15", o, h, l, c, v, "America/New_York")
    assert len(bars) == 6
    assert bars[0]["open"] == pytest.approx(o, rel=1e-9, abs=1e-9)
    assert bars[-1]["close"] == pytest.approx(c, rel=1e-9, abs=1e-9)
    assert max(b["high"] for b in bars) == pytest.approx(h, rel=1e-9, abs=1e-9)
    assert min(b["low"] for b in bars) == pytest.approx(l, rel=1e-9, abs=1e-9)
    assert sum(b["volume"] for b in bars) == pytest.approx(v, rel=1e-6, abs=1e-6)

    for i, b in enumerate(bars):
        assert b["low"] <= min(b["open"], b["close"]) + 1e-9
        assert b["high"] >= max(b["open"], b["close"]) - 1e-9
        if i > 0:
            assert b["time"] > bars[i - 1]["time"]
            assert b["open"] == pytest.approx(bars[i - 1]["close"], rel=1e-9, abs=1e-9)


def test_interpolator_is_deterministic_per_symbol_and_date():
    run1 = interpolate_daily_bar("^GSPC", "2020-03-09", 2863.89, 2863.89, 2734.43, 2746.56, 1000.0, "America/New_York")
    run2 = interpolate_daily_bar("^GSPC", "2020-03-09", 2863.89, 2863.89, 2734.43, 2746.56, 1000.0, "America/New_York")
    assert run1 == run2


def test_interpolator_session_timestamps_for_us_and_kr():
    us_bars = interpolate_daily_bar("^GSPC", "2024-01-02", 100, 105, 99, 103, 100, "America/New_York")
    us_hours = [datetime.fromtimestamp(b["time"], ZoneInfo("America/New_York")).strftime("%H:%M") for b in us_bars]
    assert us_hours == ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30"]

    kr_bars = interpolate_daily_bar("^KS11", "2024-01-02", 2600, 2650, 2590, 2640, 100, "Asia/Seoul")
    kr_hours = [datetime.fromtimestamp(b["time"], ZoneInfo("Asia/Seoul")).strftime("%H:%M") for b in kr_bars]
    assert kr_hours == ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00"]


def test_interpolate_daily_df_builds_sorted_dataframe():
    daily = pd.DataFrame(
        {
            "date": ["2024-01-02", "2024-01-03"],
            "open": [100.0, 103.0],
            "high": [105.0, 107.0],
            "low": [98.0, 101.0],
            "close": [103.0, 102.0],
            "volume": [1000.0, 1200.0],
        }
    )
    out = interpolate_daily_df("^GSPC", daily, "America/New_York")
    assert len(out) == 12
    assert list(out["source"].unique()) == ["interpolated"]
    assert out["time"].is_monotonic_increasing


def test_interpolate_daily_df_sorts_and_deduplicates_dates():
    daily = pd.DataFrame(
        {
            "date": ["2024-01-03", "2024-01-02", "2024-01-02"],
            "open": [103.0, 90.0, 100.0],
            "high": [107.0, 95.0, 105.0],
            "low": [101.0, 88.0, 98.0],
            "close": [102.0, 92.0, 103.0],
            "volume": [1200.0, 500.0, 1000.0],
        }
    )
    out = interpolate_daily_df("^GSPC", daily, "America/New_York")
    assert len(out) == 12
    assert out["time"].is_monotonic_increasing
    assert out["time"].is_unique
    assert out["date"].tolist() == ["2024-01-02"] * 6 + ["2024-01-03"] * 6
    assert out.iloc[0]["open"] == pytest.approx(100.0)
    assert out.iloc[5]["close"] == pytest.approx(103.0)


@pytest.mark.parametrize(
    "o,h,l,c",
    [
        (0.0001002345, 0.0001004567, 0.0001001234, 0.0001003456),
        (1.0000002, 1.0000004, 1.0000001, 1.0000003),
    ],
)
def test_interpolator_preserves_invariants_for_sub_1e6_precision_prices(o, h, l, c):
    bars = interpolate_daily_bar("^GSPC", "2024-01-02", o, h, l, c, 1000.0, "America/New_York")
    assert len(bars) == 6
    assert bars[0]["open"] == o
    assert bars[-1]["close"] == c
    assert max(b["high"] for b in bars) == h
    assert min(b["low"] for b in bars) == l
    for i, b in enumerate(bars):
        assert l <= b["low"] <= min(b["open"], b["close"]) <= max(b["open"], b["close"]) <= b["high"] <= h
        if i > 0:
            assert b["time"] > bars[i - 1]["time"]
            assert b["open"] == bars[i - 1]["close"]
