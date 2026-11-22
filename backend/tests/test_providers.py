import lzma
import struct
from datetime import datetime, timezone
import httpx
import pandas as pd

from app.providers.stooq import StooqProvider
from app.providers.dukascopy import DukascopyProvider
from app.providers.yahoo import YahooProvider


def test_stooq_parses_daily_csv(monkeypatch):
    csv_text = (
        "Date,Open,High,Low,Close,Volume\n"
        "1980-01-04,100.0,100.0,100.0,100.0,0\n"
        "1980-01-05,100.0,102.5,99.5,101.2,1500\n"
    )

    def mock_get(url, timeout=8.0, headers=None):
        return httpx.Response(200, text=csv_text, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", mock_get)
    df = StooqProvider().fetch_daily("^kospi")
    assert len(df) == 2
    assert list(df["date"]) == ["1980-01-04", "1980-01-05"]
    assert float(df.iloc[1]["close"]) == 101.2


def test_dukascopy_decodes_bi5_and_filters_us_regular_session():
    # 2024-01-02 in EST (UTC-5):
    # 13:00 UTC = 08:00 ET (pre-market, should be filtered out)
    # 15:00 UTC = 10:00 ET (regular session, kept)
    # 16:00 UTC = 11:00 ET (regular session, kept)
    # 22:00 UTC = 17:00 ET (after-hours, filtered out)
    month_start = datetime(2024, 1, 1, 0, 0, tzinfo=timezone.utc)
    offsets = [
        int((datetime(2024, 1, 2, h, 0, tzinfo=timezone.utc) - month_start).total_seconds())
        for h in (13, 15, 16, 22)
    ]
    # Dukascopy candle format: >5If (time_offset, open, close, low, high, volume)
    raw = b"".join(
        struct.pack(">5If", off, 4700_000, 4710_000, 4695_000, 4715_000, 12.5)
        for off in offsets
    )
    compressed = lzma.compress(raw)

    provider = DukascopyProvider()
    df = provider.decode_bi5_hourly(compressed, year=2024, month=1, point_scale=1000.0)
    assert len(df) == 4
    assert float(df.iloc[0]["open"]) == 4700.0
    assert float(df.iloc[0]["high"]) == 4715.0
    assert float(df.iloc[0]["low"]) == 4695.0
    assert float(df.iloc[0]["close"]) == 4710.0

    filtered = provider.filter_regular_session(df, "America/New_York")
    assert len(filtered) == 2
    assert list(filtered["date"]) == ["2024-01-02", "2024-01-02"]


def test_yahoo_provider_normalizes_daily_frame(monkeypatch):
    idx = pd.to_datetime(["2024-01-02", "2024-01-03"])
    fake_hist = pd.DataFrame(
        {
            "Open": [4745.2, 4725.0],
            "High": [4754.3, 4729.3],
            "Low": [4722.7, 4699.7],
            "Close": [4742.8, 4704.8],
            "Volume": [3743050000, 3950760000],
        },
        index=idx,
    )

    class FakeTicker:
        def history(self, **kwargs):
            return fake_hist

    import yfinance as yf
    monkeypatch.setattr(yf, "Ticker", lambda sym: FakeTicker())

    df = YahooProvider().fetch_daily("^GSPC")
    assert len(df) == 2
    assert list(df["date"]) == ["2024-01-02", "2024-01-03"]
    assert float(df.iloc[0]["close"]) == 4742.8


def test_yahoo_fetch_hourly_recent_emits_exact_utc_epoch_seconds(monkeypatch):
    idx = pd.DatetimeIndex(
        ["2024-01-02 09:30:00", "2024-01-02 10:30:00"],
    ).tz_localize("America/New_York")
    fake_hist = pd.DataFrame(
        {
            "Open": [4745.0, 4750.0],
            "High": [4755.0, 4760.0],
            "Low": [4740.0, 4745.0],
            "Close": [4750.0, 4755.0],
            "Volume": [1000, 2000],
        },
        index=idx,
    )

    class FakeTicker:
        def history(self, **kwargs):
            return fake_hist

    import yfinance as yf
    monkeypatch.setattr(yf, "Ticker", lambda sym: FakeTicker())

    df = YahooProvider().fetch_hourly_recent("^GSPC", timezone="America/New_York")
    expected_t0 = int(datetime(2024, 1, 2, 14, 30, tzinfo=timezone.utc).timestamp())
    expected_t1 = int(datetime(2024, 1, 2, 15, 30, tzinfo=timezone.utc).timestamp())

    assert str(df["time"].dtype) == "int64"
    assert list(df["time"]) == [expected_t0, expected_t1]
    assert list(df["date"]) == ["2024-01-02", "2024-01-02"]
