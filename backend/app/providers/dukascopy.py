import logging
import lzma
import struct
import time
from datetime import datetime, timezone as dt_timezone
import httpx
import pandas as pd

from app.providers.base import normalize_ohlcv_df

logger = logging.getLogger(__name__)

RECORD_FMT = ">5If"
RECORD_SIZE = struct.calcsize(RECORD_FMT)  # 24 bytes
_EMPTY_HOURLY_COLUMNS = ["time", "date", "open", "high", "low", "close", "volume"]


class DukascopyProvider:
    BASE_URL = "https://datafeed.dukascopy.com/datafeed"

    def __init__(self, timeout_sec: float = 8.0, cooldown_sec: float = 120.0) -> None:
        self.timeout_sec = timeout_sec
        self.cooldown_sec = cooldown_sec
        self._cooldown_until: float = 0.0

    @staticmethod
    def _empty_hourly_df() -> pd.DataFrame:
        return pd.DataFrame(columns=_EMPTY_HOURLY_COLUMNS)

    def _activate_cooldown(
        self, reason: str, instrument: str, year: int, month: int
    ) -> pd.DataFrame:
        logger.warning(
            "Dukascopy fetch aborted for %s %s (month %d): %s; entering %.0fs cooldown",
            instrument,
            year,
            month,
            reason,
            self.cooldown_sec,
        )
        self._cooldown_until = time.monotonic() + self.cooldown_sec
        return self._empty_hourly_df()

    def decode_bi5_hourly(
        self,
        raw_lzma: bytes,
        year: int,
        month: int,
        point_scale: float = 1000.0,
    ) -> pd.DataFrame:
        if not raw_lzma:
            return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])
        try:
            decompressed = lzma.decompress(raw_lzma)
        except lzma.LZMAError:
            return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])

        count = len(decompressed) // RECORD_SIZE
        if count == 0:
            return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])

        base_epoch = int(datetime(year, month, 1, 0, 0, tzinfo=dt_timezone.utc).timestamp())
        rows: list[dict] = []
        for i in range(count):
            offset, f1, f2, f3, f4, vol = struct.unpack_from(RECORD_FMT, decompressed, i * RECORD_SIZE)
            # Dukascopy BID_candles_hour_1.bi5 stores (open, close, low, high)
            o = f1 / point_scale
            c = f2 / point_scale
            l = f3 / point_scale
            h = f4 / point_scale
            rows.append(
                {
                    "time": base_epoch + int(offset),
                    "open": o,
                    "high": max(o, h, l, c),
                    "low": min(o, h, l, c),
                    "close": c,
                    "volume": float(vol),
                }
            )
        return normalize_ohlcv_df(pd.DataFrame(rows), time_col="time")

    def filter_regular_session(self, df: pd.DataFrame, timezone: str = "America/New_York") -> pd.DataFrame:
        if df.empty:
            return self._empty_hourly_df()
        utc_ts = pd.to_datetime(df["time"], unit="s", utc=True)
        local_ts = utc_ts.dt.tz_convert(timezone)
        out = df.copy()
        out["date"] = local_ts.dt.strftime("%Y-%m-%d")
        # Keep weekdays and US regular hours (09:00..15:59 ET captures 09:30..16:00 hourly bars)
        weekday_mask = local_ts.dt.day_of_week < 5
        hour_mask = (local_ts.dt.hour >= 9) & (local_ts.dt.hour <= 15)
        out = out[weekday_mask & hour_mask].reset_index(drop=True)
        return out[_EMPTY_HOURLY_COLUMNS]

    def fetch_hourly_year(
        self,
        instrument: str,
        year: int,
        point_scale: float = 1000.0,
        timezone: str = "America/New_York",
    ) -> pd.DataFrame:
        if time.monotonic() < self._cooldown_until:
            return self._empty_hourly_df()

        now = datetime.now(dt_timezone.utc)
        max_month = now.month if year == now.year else 12
        request_timeout = httpx.Timeout(
            min(self.timeout_sec, 4.0),
            connect=min(self.timeout_sec, 3.0),
        )
        budget_sec = max(self.timeout_sec, 10.0)
        deadline = time.monotonic() + budget_sec
        frames: list[pd.DataFrame] = []

        with httpx.Client(timeout=request_timeout, headers={"User-Agent": "what-if-invest/0.1"}) as client:
            for month in range(1, max_month + 1):
                if time.monotonic() >= deadline:
                    return self._activate_cooldown(
                        f"exceeded {budget_sec:.1f}s wall-clock deadline",
                        instrument,
                        year,
                        month,
                    )
                url = f"{self.BASE_URL}/{instrument.upper()}/{year}/{month - 1:02d}/BID_candles_hour_1.bi5"
                try:
                    resp = client.get(url)
                except (httpx.TimeoutException, httpx.TransportError, httpx.HTTPError) as exc:
                    return self._activate_cooldown(
                        f"{type(exc).__name__}: {exc}",
                        instrument,
                        year,
                        month,
                    )

                if resp.status_code == 404:
                    continue
                if resp.status_code >= 500 or resp.status_code != 200:
                    return self._activate_cooldown(
                        f"HTTP {resp.status_code}",
                        instrument,
                        year,
                        month,
                    )
                if not resp.content:
                    continue

                month_df = self.decode_bi5_hourly(resp.content, year, month, point_scale)
                if not month_df.empty:
                    frames.append(month_df)

        if not frames:
            return self._empty_hourly_df()
        combined = normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="time")
        return self.filter_regular_session(combined, timezone=timezone)
