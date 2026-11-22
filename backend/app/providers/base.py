from typing import Protocol
import pandas as pd


class DailyDataProvider(Protocol):
    def fetch_daily(self, symbol: str, start_date: str | None = None) -> pd.DataFrame: ...


class HourlyDataProvider(Protocol):
    def fetch_hourly_range(self, symbol: str, start_date: str, end_date: str) -> pd.DataFrame: ...


def normalize_ohlcv_df(df: pd.DataFrame, time_col: str = "time") -> pd.DataFrame:
    """Drop NaN OHLC rows, enforce numeric types, sort ascending, deduplicate keeping last."""
    if df is None or df.empty:
        return pd.DataFrame(columns=[time_col, "open", "high", "low", "close", "volume"])
    out = df.copy()
    for col in ("open", "high", "low", "close"):
        out[col] = pd.to_numeric(out[col], errors="coerce")
    if "volume" not in out.columns:
        out["volume"] = 0.0
    else:
        out["volume"] = pd.to_numeric(out["volume"], errors="coerce").fillna(0.0)
    out = out.dropna(subset=[time_col, "open", "high", "low", "close"])
    out = out[(out["open"] > 0) & (out["high"] > 0) & (out["low"] > 0) & (out["close"] > 0)]
    out["high"] = out[["open", "high", "low", "close"]].max(axis=1)
    out["low"] = out[["open", "high", "low", "close"]].min(axis=1)
    out = out.sort_values(time_col).drop_duplicates(subset=[time_col], keep="last")
    return out.reset_index(drop=True)
