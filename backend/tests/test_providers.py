import logging
import lzma
import struct
from datetime import datetime, timezone
import httpx
import pandas as pd

from app.providers.stooq import StooqProvider
from app.providers.dukascopy import DukascopyProvider
from app.providers.yahoo import YahooProvider


def _make_bi5_month(year: int, month: int, hour_utc: int = 15) -> bytes:
    month_start = datetime(year, month, 1, 0, 0, tzinfo=timezone.utc)
    day = 3 if month == 1 else 2  # weekday for 2024-01-03, 2024-02-02, 2011-09-02, etc.
    ts = datetime(year, month, day, hour_utc, 0, tzinfo=timezone.utc)
    offset = int((ts - month_start).total_seconds())
    raw = struct.pack(">5If", offset, 4700_000, 4710_000, 4695_000, 4715_000, 12.5)
    return lzma.compress(raw)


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


def test_dukascopy_decode_preserves_close_without_swapping_when_raw_high_lt_low():
    # Regression test: raw (open, close, low, high) where f4 < f3 must NOT swap h and c.
    # f1=4700 (open), f2=4710 (close), f3=4695 (low), f4=4690 (< low)
    raw = struct.pack(">5If", 3600, 4700_000, 4710_000, 4695_000, 4690_000, 5.0)
    compressed = lzma.compress(raw)

    df = DukascopyProvider().decode_bi5_hourly(compressed, year=2024, month=1, point_scale=1000.0)
    assert len(df) == 1
    assert float(df.iloc[0]["open"]) == 4700.0
    assert float(df.iloc[0]["close"]) == 4710.0
    assert float(df.iloc[0]["high"]) == 4710.0
    assert float(df.iloc[0]["low"]) == 4690.0


def test_dukascopy_503_aborts_immediately_discards_partial_year_and_activates_cooldown(
    monkeypatch, caplog
):
    from app.providers import dukascopy as dukascopy_mod

    calls: list[str] = []
    timeouts: list[object] = []
    month1_payload = _make_bi5_month(2024, 1, hour_utc=15)

    class FakeClient:
        def __init__(self, timeout=None, headers=None):
            timeouts.append(timeout)

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url: str):
            calls.append(url)
            if "/2024/00/" in url:
                return httpx.Response(200, content=month1_payload, request=httpx.Request("GET", url))
            return httpx.Response(503, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "Client", FakeClient)
    now_clock = [1000.0]
    monkeypatch.setattr(dukascopy_mod.time, "monotonic", lambda: now_clock[0])

    provider = DukascopyProvider(timeout_sec=8.0, cooldown_sec=120.0)
    with caplog.at_level(logging.WARNING):
        df = provider.fetch_hourly_year("USA500IDXUSD", year=2024)

    # Month 1 succeeded (00) and Month 2 returned 503 (01): must abort immediately,
    # NOT loop months 3..12, and NOT return partial year from Month 1.
    assert df.empty
    assert len(calls) == 2
    assert isinstance(timeouts[0], httpx.Timeout)
    assert timeouts[0].read == 4.0
    assert timeouts[0].connect == 3.0
    assert any("503" in rec.message or "USA500IDXUSD" in rec.message for rec in caplog.records)

    # Cooldown active for 120s -> subsequent call returns empty without making HTTP calls
    now_clock[0] = 1050.0
    df2 = provider.fetch_hourly_year("USA500IDXUSD", year=2024)
    assert df2.empty
    assert len(calls) == 2


def test_dukascopy_timeout_aborts_immediately_and_activates_cooldown(monkeypatch, caplog):
    from app.providers import dukascopy as dukascopy_mod

    calls: list[str] = []

    class FakeClient:
        def __init__(self, timeout=None, headers=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url: str):
            calls.append(url)
            raise httpx.ReadTimeout("timed out", request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "Client", FakeClient)
    now_clock = [2000.0]
    monkeypatch.setattr(dukascopy_mod.time, "monotonic", lambda: now_clock[0])

    provider = DukascopyProvider(timeout_sec=8.0, cooldown_sec=120.0)
    with caplog.at_level(logging.WARNING):
        df = provider.fetch_hourly_year("USA500IDXUSD", year=2024)

    assert df.empty
    assert len(calls) == 1
    assert any("USA500IDXUSD" in rec.message for rec in caplog.records)

    # Cooldown skips subsequent call
    now_clock[0] = 2010.0
    assert provider.fetch_hourly_year("USA500IDXUSD", year=2024).empty
    assert len(calls) == 1


def test_dukascopy_deadline_exceeded_aborts_partial_year_and_activates_cooldown(monkeypatch, caplog):
    from app.providers import dukascopy as dukascopy_mod

    calls: list[str] = []
    month1_payload = _make_bi5_month(2024, 1, hour_utc=15)
    now_clock = [3000.0]

    class FakeClient:
        def __init__(self, timeout=None, headers=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url: str):
            calls.append(url)
            # Simulate month 1 taking 11 seconds (exceeding max(timeout_sec, 10.0))
            now_clock[0] += 11.0
            return httpx.Response(200, content=month1_payload, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "Client", FakeClient)
    monkeypatch.setattr(dukascopy_mod.time, "monotonic", lambda: now_clock[0])

    provider = DukascopyProvider(timeout_sec=8.0, cooldown_sec=120.0)
    with caplog.at_level(logging.WARNING):
        df = provider.fetch_hourly_year("USA500IDXUSD", year=2024)

    assert df.empty
    assert len(calls) == 1
    assert any("deadline" in rec.message.lower() or "USA500IDXUSD" in rec.message for rec in caplog.records)

    now_clock[0] += 5.0
    assert provider.fetch_hourly_year("USA500IDXUSD", year=2024).empty
    assert len(calls) == 1


def test_dukascopy_404_on_early_months_continues_fetching_later_months(monkeypatch):
    calls: list[str] = []
    # 2011-09-02 is a Friday; 15:00 UTC = 11:00 EDT (regular US hours)
    sept_payload = _make_bi5_month(2011, 9, hour_utc=15)

    class FakeClient:
        def __init__(self, timeout=None, headers=None):
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def get(self, url: str):
            calls.append(url)
            if "/2011/08/" in url:
                return httpx.Response(200, content=sept_payload, request=httpx.Request("GET", url))
            return httpx.Response(404, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "Client", FakeClient)

    provider = DukascopyProvider()
    df = provider.fetch_hourly_year("USA500IDXUSD", year=2011)

    assert len(calls) == 12
    assert len(df) == 1
    assert list(df["date"]) == ["2011-09-02"]
