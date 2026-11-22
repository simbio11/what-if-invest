from pathlib import Path
import pandas as pd
import pytest

from app.providers.presets import get_symbol_spec, list_presets
from app.providers.base import normalize_ohlcv_df
from app.storage.cache import ParquetCacheStore, safe_symbol


def test_presets_contain_four_required_indices():
    presets = {p.symbol: p for p in list_presets()}
    assert set(presets.keys()) == {"^GSPC", "^IXIC", "^NDX", "^KS11"}
    assert presets["^GSPC"].timezone == "America/New_York"
    assert presets["^GSPC"].dukascopy_instrument == "USA500IDXUSD"
    assert presets["^NDX"].dukascopy_instrument == "USATECHIDXUSD"
    assert presets["^IXIC"].dukascopy_instrument is None
    assert presets["^KS11"].timezone == "Asia/Seoul"
    assert presets["^KS11"].stooq_symbol == "^kospi"


def test_arbitrary_symbol_infers_market_timezone():
    us = get_symbol_spec("AAPL")
    assert us.market == "US"
    assert us.timezone == "America/New_York"
    assert us.is_preset is False

    kr = get_symbol_spec("005930.KS")
    assert kr.market == "KR"
    assert kr.timezone == "Asia/Seoul"

    kq = get_symbol_spec("247540.KQ")
    assert kq.market == "KR"
    assert kq.timezone == "Asia/Seoul"


def test_safe_symbol_sanitizes_special_characters():
    assert safe_symbol("^GSPC") == "_GSPC"
    assert safe_symbol("005930.KS") == "005930_KS"
    assert safe_symbol("BRK-B") == "BRK-B"


def test_parquet_cache_daily_and_hourly_roundtrip(tmp_path: Path):
    store = ParquetCacheStore(tmp_path)
    df = pd.DataFrame(
        {
            "time": [1704153600, 1704240000],
            "date": ["2024-01-02", "2024-01-03"],
            "open": [100.0, 102.0],
            "high": [105.0, 106.0],
            "low": [99.0, 101.0],
            "close": [102.0, 104.0],
            "volume": [1000.0, 1200.0],
        }
    )
    assert store.read_daily("^GSPC") is None
    store.write_daily("^GSPC", df)
    loaded = store.read_daily("^GSPC")
    assert loaded is not None
    assert len(loaded) == 2
    assert list(loaded["close"]) == [102.0, 104.0]

    assert store.read_hourly_year("dukascopy", "^GSPC", 2024) is None
    store.write_hourly_year("dukascopy", "^GSPC", 2024, df)
    loaded_h = store.read_hourly_year("dukascopy", "^GSPC", 2024)
    assert loaded_h is not None
    assert len(loaded_h) == 2


def test_normalize_ohlcv_df_deduplicates_sorts_and_drops_nan():
    raw = pd.DataFrame(
        {
            "time": [200, 100, 200, 300],
            "open": [10.0, 9.0, 11.0, float("nan")],
            "high": [12.0, 10.0, 13.0, 14.0],
            "low": [9.0, 8.0, 10.0, 11.0],
            "close": [11.0, 9.5, 12.0, 13.0],
            "volume": [100.0, 50.0, 120.0, 10.0],
        }
    )
    cleaned = normalize_ohlcv_df(raw)
    assert list(cleaned["time"]) == [100, 200]
    assert float(cleaned.iloc[1]["close"]) == 12.0
