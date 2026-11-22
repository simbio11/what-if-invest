from pathlib import Path
import pandas as pd
import pytest

from app.providers.local_file import LocalFileProvider
from app.services.resolver import MarketDataResolver, InvalidDateRangeError, SymbolNotFoundError
from app.storage.cache import ParquetCacheStore


class StubYahoo:
    def __init__(self, daily_df: pd.DataFrame, hourly_df: pd.DataFrame | None = None):
        self.daily_df = daily_df
        self.hourly_df = hourly_df if hourly_df is not None else pd.DataFrame(
            columns=["time", "date", "open", "high", "low", "close", "volume"]
        )

    def fetch_daily(self, sym: str, start_date=None) -> pd.DataFrame:
        return self.daily_df.copy()

    def fetch_hourly_recent(self, sym: str, timezone: str) -> pd.DataFrame:
        return self.hourly_df.copy()


class StubStooq:
    def __init__(self, daily_df: pd.DataFrame | None = None):
        self.daily_df = daily_df if daily_df is not None else pd.DataFrame(
            columns=["date", "open", "high", "low", "close", "volume"]
        )

    def fetch_daily(self, sym: str) -> pd.DataFrame:
        return self.daily_df.copy()


class StubDukascopy:
    def __init__(self, hourly_by_year: dict[int, pd.DataFrame] | None = None):
        self.hourly_by_year = hourly_by_year or {}

    def fetch_hourly_year(self, instrument: str, year: int, point_scale: float = 1000.0, timezone: str = "America/New_York"):
        return self.hourly_by_year.get(
            year, pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        ).copy()


def _make_daily():
    return pd.DataFrame(
        {
            "date": ["2020-01-02", "2020-01-03", "2020-01-06", "2020-01-07"],
            "open": [3240.0, 3226.0, 3217.0, 3241.0],
            "high": [3258.0, 3246.0, 3246.0, 3244.0],
            "low": [3235.0, 3222.0, 3214.0, 3232.0],
            "close": [3257.0, 3234.0, 3246.0, 3237.0],
            "volume": [1000.0, 1100.0, 1200.0, 1300.0],
        }
    )


def test_resolver_merges_three_tiers_and_normalizes_dukascopy_close(tmp_path: Path):
    cache = ParquetCacheStore(tmp_path / "cache")
    local = LocalFileProvider(tmp_path / "local")

    # Local hourly covers 2020-01-07 (Priority 1)
    local_csv = (
        "datetime,open,high,low,close,volume\n"
        "2020-01-07 09:30:00,3241,3243,3235,3239,100\n"
        "2020-01-07 10:30:00,3239,3242,3232,3237,100\n"
    ).encode("utf-8")
    local.save_upload("^GSPC", "override.csv", local_csv, "America/New_York")

    # Dukascopy covers 2020-01-06 with 10x shifted CFD price (Priority 2, normalized to spot close 3246.0)
    duka_2020 = pd.DataFrame(
        {
            "time": [1578321000, 1578324600],  # 2020-01-06 09:30, 10:30 ET
            "date": ["2020-01-06", "2020-01-06"],
            "open": [3220.0, 3230.0],
            "high": [3235.0, 3260.0],
            "low": [3210.0, 3225.0],
            "close": [3230.0, 3250.0],  # spot close is 3246.0 -> factor = 3246/3250
            "volume": [10.0, 20.0],
        }
    )

    resolver = MarketDataResolver(
        cache=cache,
        local_provider=local,
        yahoo_provider=StubYahoo(_make_daily()),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy({2020: duka_2020}),
    )

    resp = resolver.get_replay_bars("^GSPC", start="2020-01-03", end="2020-01-07", context_days=1, limit_bars=100)
    # 2020-01-02 (context, 6 interpolated) + 2020-01-03 (6 interpolated) + 2020-01-06 (2 dukascopy) + 2020-01-07 (2 local)
    assert len(resp.bars) == 16
    assert sum(1 for b in resp.bars if b.is_context) == 6

    sources_by_idx = [b.source for b in resp.bars]
    assert sources_by_idx[:12] == ["interpolated"] * 12
    assert sources_by_idx[12:14] == ["dukascopy"] * 2
    assert sources_by_idx[14:16] == ["local"] * 2

    # Dukascopy last bar on 2020-01-06 must align exactly to spot daily close 3246.0
    assert resp.bars[13].close == pytest.approx(3246.0, rel=1e-6)
    # Timestamps strictly ascending
    times = [b.time for b in resp.bars]
    assert times == sorted(set(times))


def test_resolver_chunk_pagination_aligns_on_trading_days(tmp_path: Path):
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=LocalFileProvider(tmp_path / "local"),
        yahoo_provider=StubYahoo(_make_daily()),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )

    page1 = resolver.get_replay_bars("^GSPC", start="2020-01-02", end="2020-01-07", context_days=0, limit_bars=10)
    # 10 bars requested -> fits 2 full trading days = 12 bars (aligned to day boundary), next_cursor = 2020-01-06
    assert len(page1.bars) == 12
    assert page1.has_more is True
    assert page1.next_cursor == "2020-01-06"

    page2 = resolver.get_replay_bars(
        "^GSPC", start="2020-01-02", end="2020-01-07", context_days=0, cursor=page1.next_cursor, limit_bars=10
    )
    assert len(page2.bars) == 12
    assert page2.has_more is False
    assert page2.next_cursor is None
    assert page2.bars[0].time > page1.bars[-1].time


def test_resolver_rejects_invalid_range_and_unknown_symbol(tmp_path: Path):
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=LocalFileProvider(tmp_path / "local"),
        yahoo_provider=StubYahoo(pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )
    with pytest.raises(InvalidDateRangeError):
        resolver.get_replay_bars("^GSPC", start="2024-05-01", end="2024-01-01")
    with pytest.raises(SymbolNotFoundError):
        resolver.get_overview("NO_SUCH_TICKER_XYZ")


def test_resolver_overview_notice_and_list_symbols(tmp_path: Path):
    cache = ParquetCacheStore(tmp_path / "cache")
    local = LocalFileProvider(tmp_path / "local")
    custom_csv = (
        "date,open,high,low,close,volume\n"
        "2023-05-01,100,105,99,104,500\n"
        "2023-05-02,104,108,103,107,600\n"
    ).encode("utf-8")
    local.save_upload("CUSTOM1", "custom.csv", custom_csv, "America/New_York")

    resolver = MarketDataResolver(
        cache=cache,
        local_provider=local,
        yahoo_provider=StubYahoo(_make_daily()),
        stooq_provider=StubStooq(),  # empty -> triggers notice for ^KS11
        dukascopy_provider=StubDukascopy(),
    )

    overview = resolver.get_overview("^KS11")
    assert overview.symbol == "^KS11"
    assert overview.notice is not None
    assert len(overview.bars) == 4
    assert all(seg.from_date <= seg.to_date for seg in overview.coverage)

    symbols = resolver.list_symbols()
    by_sym = {s.symbol: s for s in symbols}
    assert "^GSPC" in by_sym and by_sym["^GSPC"].is_preset is True
    assert "CUSTOM1" in by_sym
    assert by_sym["CUSTOM1"].is_preset is False
    assert by_sym["CUSTOM1"].has_local_data is True
    assert by_sym["CUSTOM1"].min_date == "2023-05-01"
    assert by_sym["CUSTOM1"].max_date == "2023-05-02"


def test_resolver_yahoo_1h_recent_and_local_interpolated_and_past_cursor(tmp_path: Path):
    from datetime import date, datetime, timedelta
    from zoneinfo import ZoneInfo

    recent_day = (date.today() - timedelta(days=3)).isoformat()
    earlier_day = (date.today() - timedelta(days=10)).isoformat()
    tz = ZoneInfo("America/New_York")
    y, m, d = (int(p) for p in recent_day.split("-"))
    t1 = int(datetime(y, m, d, 9, 30, tzinfo=tz).timestamp())
    t2 = int(datetime(y, m, d, 10, 30, tzinfo=tz).timestamp())

    daily = pd.DataFrame(
        {
            "date": [earlier_day, recent_day],
            "open": [100.0, 102.0],
            "high": [103.0, 105.0],
            "low": [99.0, 101.0],
            "close": [102.0, 104.0],
            "volume": [1000.0, 1100.0],
        }
    )
    hourly_recent = pd.DataFrame(
        {
            "time": [t1, t2],
            "date": [recent_day, recent_day],
            "open": [102.0, 103.0],
            "high": [104.0, 105.0],
            "low": [101.0, 102.5],
            "close": [103.0, 104.0],
            "volume": [500.0, 600.0],
        }
    )

    local = LocalFileProvider(tmp_path / "local")
    local_daily_csv = (
        "date,open,high,low,close,volume\n"
        f"{earlier_day},100,103,99,102,1000\n"
    ).encode("utf-8")
    local.save_upload("^IXIC", "daily_override.csv", local_daily_csv, "America/New_York")

    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=local,
        yahoo_provider=StubYahoo(daily, hourly_recent),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )

    resp = resolver.get_replay_bars("^IXIC", start=earlier_day, end=recent_day, context_days=0, limit_bars=100)
    assert [b.source for b in resp.bars[:6]] == ["local_interpolated"] * 6
    assert [b.source for b in resp.bars[6:]] == ["yahoo_1h"] * 2
    assert resp.replay_start_time == resp.bars[0].time

    future_cursor = (date.today() + timedelta(days=1)).isoformat()
    empty_resp = resolver.get_replay_bars("^IXIC", start=earlier_day, end=recent_day, cursor=future_cursor)
    assert empty_resp.bars == []
    assert empty_resp.has_more is False
    assert empty_resp.next_cursor is None
    assert empty_resp.replay_start_time is None


def test_resolver_pre_1970_bars_preserve_negative_timestamps(tmp_path: Path):
    pre_1970_daily = pd.DataFrame(
        {
            "date": ["1929-10-24", "1929-10-25"],
            "open": [28.0, 27.5],
            "high": [29.0, 28.5],
            "low": [26.0, 26.5],
            "close": [27.5, 28.0],
            "volume": [1000.0, 1200.0],
        }
    )
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=LocalFileProvider(tmp_path / "local"),
        yahoo_provider=StubYahoo(pre_1970_daily),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )

    resp = resolver.get_replay_bars("^GSPC", start="1929-10-24", end="1929-10-25", context_days=0, limit_bars=50)
    assert len(resp.bars) == 12
    assert resp.replay_start_time is not None
    assert resp.replay_start_time < 0
    times = [b.time for b in resp.bars]
    assert all(t < 0 for t in times)
    assert times == sorted(set(times))


def test_resolver_build_coverage_handles_before_after_cutoff_and_local_daily(tmp_path: Path):
    from datetime import date, timedelta

    # 1) Non-Dukascopy (^IXIC) entirely before yahoo_1h 720-day cutoff -> single "interpolated" segment
    old_daily = pd.DataFrame(
        {
            "date": ["2010-01-04", "2010-01-05"],
            "open": [100.0, 101.0],
            "high": [102.0, 103.0],
            "low": [99.0, 100.0],
            "close": [101.0, 102.0],
            "volume": [1000.0, 1100.0],
        }
    )
    local1 = LocalFileProvider(tmp_path / "local1")
    local_daily_csv = (
        "date,open,high,low,close,volume\n"
        "2010-01-04,100,102,99,101,1000\n"
    ).encode("utf-8")
    local1.save_upload("^IXIC", "daily.csv", local_daily_csv, "America/New_York")

    r_old = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache1"),
        local_provider=local1,
        yahoo_provider=StubYahoo(old_daily),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )
    ov_old = r_old.get_overview("^IXIC")
    assert [(c.from_date, c.to_date, c.source) for c in ov_old.coverage] == [
        ("2010-01-04", "2010-01-05", "interpolated"),
        ("2010-01-04", "2010-01-04", "local_interpolated"),
    ]

    # 2) Dukascopy (^GSPC) entirely after 2011-09-19 cutoff -> single "dukascopy" segment
    post_duka_daily = pd.DataFrame(
        {
            "date": ["2020-01-02", "2020-01-03"],
            "open": [3240.0, 3226.0],
            "high": [3258.0, 3246.0],
            "low": [3235.0, 3222.0],
            "close": [3257.0, 3234.0],
            "volume": [1000.0, 1100.0],
        }
    )
    r_duka = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache2"),
        local_provider=LocalFileProvider(tmp_path / "local2"),
        yahoo_provider=StubYahoo(post_duka_daily),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )
    ov_duka = r_duka.get_overview("^GSPC")
    assert [(c.from_date, c.to_date, c.source) for c in ov_duka.coverage] == [
        ("2020-01-02", "2020-01-03", "dukascopy"),
    ]

    # 3) Non-Dukascopy (^IXIC) entirely after yahoo_1h 720-day cutoff -> single "yahoo_1h" segment
    d1 = (date.today() - timedelta(days=5)).isoformat()
    d2 = (date.today() - timedelta(days=3)).isoformat()
    recent_daily = pd.DataFrame(
        {
            "date": [d1, d2],
            "open": [100.0, 101.0],
            "high": [102.0, 103.0],
            "low": [99.0, 100.0],
            "close": [101.0, 102.0],
            "volume": [1000.0, 1100.0],
        }
    )
    r_recent = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache3"),
        local_provider=LocalFileProvider(tmp_path / "local3"),
        yahoo_provider=StubYahoo(recent_daily),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )
    ov_recent = r_recent.get_overview("^IXIC")
    assert [(c.from_date, c.to_date, c.source) for c in ov_recent.coverage] == [
        (d1, d2, "yahoo_1h"),
    ]
