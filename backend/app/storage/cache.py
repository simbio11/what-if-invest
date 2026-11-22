import re
from pathlib import Path
import pandas as pd


def safe_symbol(symbol: str) -> str:
    return re.sub(r"[^A-Za-z0-9\-]", "_", symbol.strip().upper())


class ParquetCacheStore:
    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.daily_dir = cache_dir / "daily"
        self.hourly_dir = cache_dir / "hourly"

    def daily_path(self, symbol: str) -> Path:
        return self.daily_dir / f"{safe_symbol(symbol)}.parquet"

    def hourly_year_path(self, provider: str, symbol: str, year: int) -> Path:
        return self.hourly_dir / provider / f"{safe_symbol(symbol)}_{year}.parquet"

    def read_daily(self, symbol: str) -> pd.DataFrame | None:
        path = self.daily_path(symbol)
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def write_daily(self, symbol: str, df: pd.DataFrame) -> Path:
        path = self.daily_path(symbol)
        path.parent.mkdir(parents=True, exist_ok=True)
        df.to_parquet(path, index=False)
        return path

    def read_hourly_year(self, provider: str, symbol: str, year: int) -> pd.DataFrame | None:
        path = self.hourly_year_path(provider, symbol, year)
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def write_hourly_year(self, provider: str, symbol: str, year: int, df: pd.DataFrame) -> Path:
        path = self.hourly_year_path(provider, symbol, year)
        path.parent.mkdir(parents=True, exist_ok=True)
        df.to_parquet(path, index=False)
        return path
