import lzma
import struct
from datetime import datetime, timezone as dt_timezone
import httpx
import pandas as pd

from app.providers.base import normalize_ohlcv_df

RECORD_FMT = ">5If"
RECORD_SIZE = struct.calcsize(RECORD_FMT)  # 24 bytes


class DukascopyProvider:
    BASE_URL = "https://datafeed.dukascopy.com/datafeed"

    def __init__(self, timeout_sec: float = 8.0) -> None:
        self.timeout_sec = timeout_sec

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
            # Defensive guard in case a feed variant emits (open, high, low, close)
            if h < l:
                h, c = c, h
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
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        utc_ts = pd.to_datetime(df["time"], unit="s", utc=True)
        local_ts = utc_ts.dt.tz_convert(timezone)
        out = df.copy()
        out["date"] = local_ts.dt.strftime("%Y-%m-%d")
        # Keep weekdays and US regular hours (09:00..15:59 ET captures 09:30..16:00 hourly bars)
        weekday_mask = local_ts.dt.day_of_week < 5
        hour_mask = (local_ts.dt.hour >= 9) & (local_ts.dt.hour <= 15)
        out = out[weekday_mask & hour_mask].reset_index(drop=True)
        return out[["time", "date", "open", "high", "low", "close", "volume"]]

    def fetch_hourly_year(
        self,
        instrument: str,
        year: int,
        point_scale: float = 1000.0,
        timezone: str = "America/New_York",
    ) -> pd.DataFrame:
        now = datetime.now(dt_timezone.utc)
        max_month = now.month if year == now.year else 12
        frames: list[pd.DataFrame] = []
        with httpx.Client(timeout=self.timeout_sec, headers={"User-Agent": "what-if-invest/0.1"}) as client:
            for month in range(1, max_month + 1):
                url = f"{self.BASE_URL}/{instrument.upper()}/{year}/{month - 1:02d}/BID_candles_hour_1.bi5"
                try:
                    resp = client.get(url)
                    if resp.status_code != 200 or not resp.content:
                        continue
                    month_df = self.decode_bi5_hourly(resp.content, year, month, point_scale)
                    if not month_df.empty:
                        frames.append(month_df)
                except Exception:
                    continue
        if not frames:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        combined = normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="time")
        return self.filter_regular_session(combined, timezone=timezone)
