import pandas as pd
import yfinance as yf

from app.providers.base import normalize_ohlcv_df


class YahooProvider:
    def fetch_daily(self, yahoo_symbol: str, start_date: str | None = None) -> pd.DataFrame:
        try:
            ticker = yf.Ticker(yahoo_symbol)
            if start_date:
                hist = ticker.history(start=start_date, interval="1d", auto_adjust=False)
            else:
                hist = ticker.history(period="max", interval="1d", auto_adjust=False)
        except Exception:
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        if hist is None or hist.empty:
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        idx = pd.to_datetime(hist.index)
        if idx.tz is not None:
            idx = idx.tz_localize(None)
        df = pd.DataFrame(
            {
                "date": idx.strftime("%Y-%m-%d"),
                "open": hist["Open"].values,
                "high": hist["High"].values,
                "low": hist["Low"].values,
                "close": hist["Close"].values,
                "volume": hist["Volume"].values if "Volume" in hist.columns else 0.0,
            }
        )
        return normalize_ohlcv_df(df, time_col="date")

    def fetch_hourly_recent(self, yahoo_symbol: str, timezone: str) -> pd.DataFrame:
        try:
            ticker = yf.Ticker(yahoo_symbol)
            hist = ticker.history(period="720d", interval="1h", auto_adjust=False)
        except Exception:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])

        if hist is None or hist.empty:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])

        idx = pd.to_datetime(hist.index)
        if idx.tz is None:
            idx = idx.tz_localize(timezone).tz_convert("UTC")
        else:
            idx = idx.tz_convert("UTC")
        local_idx = idx.tz_convert(timezone)

        df = pd.DataFrame(
            {
                "time": idx.as_unit("s").astype("int64"),
                "date": local_idx.strftime("%Y-%m-%d"),
                "open": hist["Open"].values,
                "high": hist["High"].values,
                "low": hist["Low"].values,
                "close": hist["Close"].values,
                "volume": hist["Volume"].values if "Volume" in hist.columns else 0.0,
            }
        )
        return normalize_ohlcv_df(df, time_col="time")
