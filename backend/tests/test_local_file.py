import io
from pathlib import Path
import pandas as pd
import pytest

from app.providers.local_file import LocalFileProvider, LocalFileValidationError


def test_upload_hourly_csv_with_column_aliases(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    csv_bytes = (
        "DateTime,O,H,L,C,Vol\n"
        "2024-01-02 09:30:00,100,102,99,101,500\n"
        "2024-01-02 10:30:00,101,103,100,102,600\n"
        "2024-01-02 11:30:00,102,104,101,103,700\n"
    ).encode("utf-8")

    meta = provider.save_upload("^GSPC", "spx_1h.csv", csv_bytes, "America/New_York")
    assert meta["granularity"] == "hourly"
    assert meta["rows_imported"] == 3
    assert meta["from_date"] == "2024-01-02"
    assert meta["to_date"] == "2024-01-02"
    assert provider.has_local_data("^GSPC") is True
    assert "^GSPC" in provider.list_local_symbols()

    df = provider.load_hourly("^GSPC")
    assert df is not None
    assert len(df) == 3
    assert df["time"].is_monotonic_increasing
    assert int(df["time"].iloc[0]) == 1704205800


def test_upload_unix_ms_timestamps_and_rejects_bad_inputs(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    # 2024-01-02 14:30:00Z and 15:30:00Z in Unix ms
    csv_bytes = (
        "timestamp,open,high,low,close\n"
        "1704205800000,100,102,99,101\n"
        "1704209400000,101,103,100,102\n"
    ).encode("utf-8")
    meta = provider.save_upload("MSFT", "msft.csv", csv_bytes, "America/New_York")
    assert meta["granularity"] == "hourly"
    df = provider.load_hourly("MSFT")
    assert df is not None
    assert list(df["time"]) == [1704205800, 1704209400]

    with pytest.raises(LocalFileValidationError, match="지원하지 않는 파일 형식"):
        provider.save_upload("MSFT", "bad.txt", b"hello", "America/New_York")

    with pytest.raises(LocalFileValidationError, match="0보다 커야"):
        provider.save_upload(
            "MSFT",
            "zero.csv",
            b"date,open,high,low,close\n2024-01-02,0,10,9,10\n",
            "America/New_York",
        )


def test_upload_daily_parquet_auto_detected_as_daily(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    src = pd.DataFrame(
        {
            "date": ["2024-01-02", "2024-01-03", "2024-01-04"],
            "open": [10.0, 11.0, 12.0],
            "high": [12.0, 13.0, 14.0],
            "low": [9.0, 10.0, 11.0],
            "close": [11.0, 12.0, 13.0],
        }
    )
    buf = io.BytesIO()
    src.to_parquet(buf, index=False)

    meta = provider.save_upload("CUSTOM1", "daily.parquet", buf.getvalue(), "America/New_York")
    assert meta["granularity"] == "daily"
    assert meta["rows_imported"] == 3
    daily = provider.load_daily("CUSTOM1")
    assert daily is not None
    assert list(daily["date"]) == ["2024-01-02", "2024-01-03", "2024-01-04"]


def test_upload_rejects_missing_required_columns(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    bad_csv = b"date,open,close\n2024-01-02,100,101\n"
    with pytest.raises(LocalFileValidationError, match="필수 컬럼"):
        provider.save_upload("AAPL", "bad.csv", bad_csv, "America/New_York")


def test_upload_rejects_invalid_prices_and_high_lt_low(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    bad_csv = b"date,open,high,low,close\n2024-01-02,100,90,95,98\n"
    with pytest.raises(LocalFileValidationError, match="high"):
        provider.save_upload("AAPL", "bad_hl.csv", bad_csv, "America/New_York")


def test_upload_mixed_timezone_offsets_across_dst(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    csv_bytes = (
        "datetime,open,high,low,close\n"
        "2024-11-03 00:30:00-04:00,100,101,99,100.5\n"
        "2024-11-03 01:30:00-04:00,100.5,102,100,101\n"
        "2024-11-03 01:30:00-05:00,101,103,100.5,102\n"
        "2024-11-03 02:30:00-05:00,102,104,101,103\n"
    ).encode("utf-8")

    meta = provider.save_upload("SPY", "spy_dst_offsets.csv", csv_bytes, "America/New_York")
    assert meta["granularity"] == "hourly"
    assert meta["rows_imported"] == 4
    df = provider.load_hourly("SPY")
    assert df is not None
    assert list(df["time"]) == [1730608200, 1730611800, 1730615400, 1730619000]


def test_upload_naive_dst_fallback_preserves_ambiguous_bars(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    csv_bytes = (
        "datetime,open,high,low,close\n"
        "2024-11-03 00:30:00,100,101,99,100.5\n"
        "2024-11-03 01:30:00,100.5,102,100,101\n"
        "2024-11-03 01:30:00,101,103,100.5,102\n"
        "2024-11-03 02:30:00,102,104,101,103\n"
    ).encode("utf-8")

    meta = provider.save_upload("QQQ", "qqq_dst_naive.csv", csv_bytes, "America/New_York")
    assert meta["granularity"] == "hourly"
    assert meta["rows_imported"] == 4
    df = provider.load_hourly("QQQ")
    assert df is not None
    assert list(df["time"]) == [1730608200, 1730611800, 1730615400, 1730619000]

    # Non-inferrable single ambiguous timestamp falls back to ambiguous=True (DST first occurrence)
    single_csv = (
        "datetime,open,high,low,close\n"
        "2024-11-03 01:30:00,100,102,99,101\n"
    ).encode("utf-8")
    meta_single = provider.save_upload("DIA", "dia_single_dst.csv", single_csv, "America/New_York")
    assert meta_single["rows_imported"] == 1
    df_single = provider.load_daily("DIA")
    assert df_single is not None
    assert list(df_single["date"]) == ["2024-11-03"]


def test_symbol_dir_normalizes_whitespace_and_case(tmp_path: Path):
    provider = LocalFileProvider(tmp_path)
    assert provider._symbol_dir("  ^gspc ") == provider._symbol_dir("^GSPC")
    csv_bytes = (
        "date,open,high,low,close\n"
        "2024-01-02,100,102,99,101\n"
    ).encode("utf-8")
    provider.save_upload("  aapl ", "aapl.csv", csv_bytes, "America/New_York")
    assert provider.has_local_data("AAPL") is True
    assert provider.load_daily(" aapl ") is not None
