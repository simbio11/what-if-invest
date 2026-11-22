import io
import httpx
import pandas as pd

from app.providers.base import normalize_ohlcv_df


class StooqProvider:
    BASE_URL = "https://stooq.com/q/d/l/"

    def __init__(self, timeout_sec: float = 8.0) -> None:
        self.timeout_sec = timeout_sec

    def fetch_daily(self, stooq_symbol: str) -> pd.DataFrame:
        url = f"{self.BASE_URL}?s={stooq_symbol.lower()}&i=d"
        try:
            resp = httpx.get(
                url,
                timeout=self.timeout_sec,
                headers={"User-Agent": "what-if-invest/0.1"},
            )
            if resp.status_code != 200 or "No data" in resp.text or "Date,Open" not in resp.text:
                return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])
            raw = pd.read_csv(io.StringIO(resp.text))
        except Exception:
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        if raw.empty or "Date" not in raw.columns:
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        df = pd.DataFrame(
            {
                "date": pd.to_datetime(raw["Date"], errors="coerce").dt.strftime("%Y-%m-%d"),
                "open": raw["Open"],
                "high": raw["High"],
                "low": raw["Low"],
                "close": raw["Close"],
                "volume": raw["Volume"] if "Volume" in raw.columns else 0.0,
            }
        )
        return normalize_ohlcv_df(df, time_col="date")
