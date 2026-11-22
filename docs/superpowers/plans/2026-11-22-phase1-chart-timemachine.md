# Phase 1: Historical Chart Time-Machine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Phase 1 Historical Chart Time-Machine local web application that displays ultra-long historical charts (S&P 500 1927~, NASDAQ 1971~, NASDAQ 100 1985~, KOSPI 1980~, plus arbitrary Yahoo tickers and uploaded CSV/Parquet files) and replays any selected date forward in an immersive dark trading terminal at 6 market-hours/second with hidden future bars and skipped market closures.

**Architecture:** A two-process local web app consisting of a Python 3.14 FastAPI backend (handling multi-tier market data fetching, deterministic daily-to-hourly OHLC interpolation, local CSV/Parquet uploads, and Parquet disk caching) and a React + Vite + TypeScript frontend (hosting a pure-TypeScript 60fps `ReplayEngine` with Phase 2–3 event hooks and a TradingView `lightweight-charts` v5 trading terminal UI).

**Tech Stack:** Python 3.14, `uv`, FastAPI, Uvicorn, Pydantic v2, Pandas, PyArrow, `yfinance`, `httpx`, `pytest`; Node.js 24, React 19, Vite 6, TypeScript 5, `lightweight-charts` v5, `vitest`.

**Spec:** `docs/superpowers/specs/2026-11-22-phase1-chart-timemachine-design.md`

## Global Constraints

- OS / Shell: Windows with PowerShell 5.1 (`;` separates commands, avoid `&&`).
- Runtime floors: Python 3.14 (`uv` available), Node.js 24 (`npm` available).
- `lightweight-charts` v5 API ONLY: use `chart.addSeries(CandlestickSeries, ...)` / `LineSeries` / `AreaSeries` — `addCandlestickSeries()` was removed in v5.
- Data priority chain per trading date: `local` (CSV/Parquet) > `dukascopy` (`^GSPC`/`^NDX` 2011~) > `yahoo_1h` (recent ~730d) > `interpolated` (ultra-long daily OHLC decomposed into 6 deterministic hourly bars).
- All replay bar timestamps are strictly ascending UTC Unix epoch seconds (`int`), never duplicated.
- Trading terminal dark layout: main replay chart occupies ~75–80% of 100vh viewport; future bars after current replay cursor are never loaded into the main chart series.
- Error responses always return JSON `{ "detail": "<Korean message>", "code": "<ERROR_CODE>" }`.
- Runtime cache and uploaded files live under `data/` (gitignored, never committed).

---

## File Structure

### Root
- `.gitignore` — ignores `data/`, `.venv/`, `node_modules/`, `dist/`, `__pycache__/`, `.pytest_cache/`
- `scripts/dev.ps1` — starts FastAPI backend (`localhost:8000`) and Vite frontend (`localhost:5173`) in one command
- `README.md` — setup, launch, and Phase 1 usage instructions

### Backend (`backend/`)
- `backend/pyproject.toml` — Python package metadata, dependencies, pytest config
- `backend/app/__init__.py`
- `backend/app/config.py` — paths (`DATA_DIR`, `CACHE_DIR`, `LOCAL_DIR`), timeouts, CORS origins
- `backend/app/models.py` — Pydantic v2 models (`SymbolInfo`, `DailyBar`, `ReplayBar`, `CoverageSegment`, `OverviewResponse`, `ReplayBarsResponse`, `UploadResponse`, `ApiError`)
- `backend/app/providers/__init__.py`
- `backend/app/providers/base.py` — `DailyDataProvider` & `HourlyDataProvider` protocols, DataFrame normalization helpers
- `backend/app/providers/presets.py` — preset registry (`^GSPC`, `^IXIC`, `^NDX`, `^KS11`) + arbitrary ticker metadata resolver
- `backend/app/providers/local_file.py` — CSV/Parquet schema validation, granularity detection, persistence under `data/local/`, symbol listing
- `backend/app/providers/yahoo.py` — `yfinance` daily & 1h provider
- `backend/app/providers/stooq.py` — Stooq CSV daily provider (`^kospi` 1980~)
- `backend/app/providers/dukascopy.py` — Dukascopy `.bi5` (LZMA `>5If`) monthly/yearly lazy fetcher + US regular-session filter
- `backend/app/storage/__init__.py`
- `backend/app/storage/cache.py` — safe symbol slugging, Parquet read/write for daily & hourly caches
- `backend/app/services/__init__.py`
- `backend/app/services/interpolator.py` — deterministic `sha256`-seeded daily OHLC → 6 hourly bars converter preserving exact O/H/L/C/V invariants
- `backend/app/services/resolver.py` — 3-tier merge orchestrator, Dukascopy spot-close scaling, trading-day aligned chunk pagination
- `backend/app/api/__init__.py`
- `backend/app/api/routes.py` — `/api/symbols`, `/api/symbols/{symbol}/overview`, `/api/symbols/{symbol}/replay-bars`, `/api/symbols/{symbol}/upload`
- `backend/app/main.py` — FastAPI app factory, CORS, custom exception handlers

### Backend Tests (`backend/tests/`)
- `backend/tests/test_cache_and_presets.py`
- `backend/tests/test_interpolator.py`
- `backend/tests/test_local_file.py`
- `backend/tests/test_providers.py`
- `backend/tests/test_resolver.py`
- `backend/tests/test_api.py`

### Frontend (`frontend/`)
- `frontend/package.json` — React 19, Vite 6, TypeScript 5, `lightweight-charts` v5, `vitest`
- `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/index.html`
- `frontend/src/api/client.ts` — typed REST client + error wrapper
- `frontend/src/engine/types.ts` — `ReplayBar`, `ReplayState`, `ReplayHooks` (Phase 2–3 contracts)
- `frontend/src/engine/replayEngine.ts` — pure TypeScript 60fps replay clock, sub-bar interpolation, seek/step/speed/prefetch logic
- `frontend/src/styles/terminal.css` — dark trading terminal stylesheet (`100vh` layout, ~80% main chart)
- `frontend/src/components/TopBar.tsx` — preset tabs, ticker search, CSV upload trigger, simulation clock, live price/change, source badge, chart type toggle
- `frontend/src/components/MainReplayChart.tsx` — `lightweight-charts` v5 candlestick/line chart with strict future hiding & auto-follow
- `frontend/src/components/PlaybackBar.tsx` — play/pause, step back/forward, reset, speed presets (`1h/s`–`1달/s`) + slider, start/end date inputs & progress bar
- `frontend/src/components/OverviewMinimap.tsx` — full-history area chart, single-click jump + auto-play, range highlight, spoiler blur toggle, collapse/expand
- `frontend/src/components/UploadModal.tsx` — CSV/Parquet file upload dialog with instant feedback
- `frontend/src/App.tsx`, `frontend/src/main.tsx`
- `frontend/tests/replayEngine.test.ts`

---

### Task 1: Project Scaffold, Config, Models, Presets & Parquet Cache Store

**Files:**
- Create: `.gitignore`
- Create: `backend/pyproject.toml`
- Create: `backend/app/__init__.py`
- Create: `backend/app/config.py`
- Create: `backend/app/models.py`
- Create: `backend/app/providers/__init__.py`
- Create: `backend/app/providers/base.py`
- Create: `backend/app/providers/presets.py`
- Create: `backend/app/storage/__init__.py`
- Create: `backend/app/storage/cache.py`
- Test: `backend/tests/test_cache_and_presets.py`

**Interfaces:**
- Consumes: none (foundation task)
- Produces:
  - `Settings` (`data_dir: Path`, `cache_dir: Path`, `local_dir: Path`, `http_timeout_sec: float = 8.0`)
  - Models: `DataSourceTag`, `SymbolInfo`, `DailyBar`, `ReplayBar`, `CoverageSegment`, `SymbolsResponse`, `OverviewResponse`, `ReplayBarsResponse`, `UploadResponse`
  - `PresetSpec` & `get_symbol_spec(symbol: str) -> PresetSpec`, `list_presets() -> list[PresetSpec]`
  - `ParquetCacheStore(cache_dir: Path)`: `safe_symbol(symbol: str) -> str`, `read_daily(symbol) -> pd.DataFrame | None`, `write_daily(symbol, df)`, `read_hourly_year(provider, symbol, year) -> pd.DataFrame | None`, `write_hourly_year(provider, symbol, year, df)`
  - `normalize_ohlcv_df(df: pd.DataFrame) -> pd.DataFrame` (in `providers/base.py`)

- [ ] **Step 1: Create `.gitignore` and `backend/pyproject.toml`**

```gitignore
# Runtime market data & uploads
data/

# Python
.venv/
__pycache__/
*.py[cod]
.pytest_cache/

# Node / Frontend
frontend/node_modules/
frontend/dist/
*.log
```

```toml
# backend/pyproject.toml
[project]
name = "what-if-invest-backend"
version = "0.1.0"
description = "Historical chart time-machine & market data backend"
requires-python = ">=3.11"
dependencies = [
    "fastapi>=0.115.0",
    "uvicorn[standard]>=0.32.0",
    "pydantic>=2.9.0",
    "pandas>=2.2.0",
    "pyarrow>=18.0.0",
    "yfinance>=0.2.50",
    "httpx>=0.28.0",
    "python-multipart>=0.0.12",
    "tzdata>=2024.2",
]

[project.optional-dependencies]
dev = [
    "pytest>=8.3.0",
    "pytest-asyncio>=0.24.0",
]

[tool.pytest.ini_options]
pythonpath = ["."]
testpaths = ["tests"]
```

- [ ] **Step 2: Create virtual environment and install backend dependencies with `uv`**

Run:
```powershell
cd backend; uv venv .venv; uv pip install --python .venv/Scripts/python.exe -e ".[dev]"
```
Expected: Virtual environment created in `backend/.venv` and all packages installed cleanly.

- [ ] **Step 3: Write the failing test `backend/tests/test_cache_and_presets.py`**

```python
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
```

- [ ] **Step 4: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_cache_and_presets.py -v
```
Expected: FAIL with `ModuleNotFoundError: No module named 'app'`.

- [ ] **Step 5: Implement config, models, base, presets, and Parquet cache store**

Create empty `__init__.py` files in `backend/app/`, `backend/app/providers/`, `backend/app/storage/`.

```python
# backend/app/config.py
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    project_root: Path
    data_dir: Path
    cache_dir: Path
    local_dir: Path
    http_timeout_sec: float = 8.0
    cors_origins: tuple[str, ...] = (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    )

    @classmethod
    def default(cls) -> "Settings":
        project_root = Path(__file__).resolve().parents[2]
        data_dir = project_root / "data"
        return cls(
            project_root=project_root,
            data_dir=data_dir,
            cache_dir=data_dir / "cache",
            local_dir=data_dir / "local",
        )
```

```python
# backend/app/models.py
from typing import Literal
from pydantic import BaseModel

DataSourceTag = Literal[
    "local",
    "local_interpolated",
    "dukascopy",
    "yahoo_1h",
    "interpolated",
]


class SymbolInfo(BaseModel):
    symbol: str
    name: str
    market: Literal["US", "KR"]
    timezone: str
    is_preset: bool
    has_local_data: bool = False
    min_date: str | None = None
    max_date: str | None = None


class SymbolsResponse(BaseModel):
    symbols: list[SymbolInfo]


class DailyBar(BaseModel):
    time: str  # YYYY-MM-DD
    open: float
    high: float
    low: float
    close: float
    volume: float


class CoverageSegment(BaseModel):
    from_date: str
    to_date: str
    source: DataSourceTag


class OverviewResponse(BaseModel):
    symbol: str
    name: str
    market: Literal["US", "KR"]
    timezone: str
    min_date: str
    max_date: str
    bars: list[DailyBar]
    coverage: list[CoverageSegment]
    notice: str | None = None


class ReplayBar(BaseModel):
    time: int  # UTC Unix seconds
    open: float
    high: float
    low: float
    close: float
    volume: float
    source: DataSourceTag
    is_context: bool


class ReplayBarsResponse(BaseModel):
    symbol: str
    timezone: str
    replay_start_time: int | None
    bars: list[ReplayBar]
    next_cursor: str | None
    has_more: bool


class UploadResponse(BaseModel):
    symbol: str
    granularity: Literal["hourly", "daily"]
    rows_imported: int
    from_date: str
    to_date: str


class ApiError(BaseModel):
    detail: str
    code: str
```

```python
# backend/app/providers/presets.py
from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class PresetSpec:
    symbol: str
    name: str
    market: Literal["US", "KR"]
    timezone: str
    is_preset: bool
    yahoo_symbol: str
    stooq_symbol: str | None = None
    dukascopy_instrument: str | None = None
    dukascopy_point_scale: float = 1000.0
    dukascopy_start_year: int | None = None
    known_min_date: str | None = None


_PRESETS: dict[str, PresetSpec] = {
    "^GSPC": PresetSpec(
        symbol="^GSPC",
        name="S&P 500",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^GSPC",
        dukascopy_instrument="USA500IDXUSD",
        dukascopy_point_scale=1000.0,
        dukascopy_start_year=2011,
        known_min_date="1927-12-30",
    ),
    "^IXIC": PresetSpec(
        symbol="^IXIC",
        name="NASDAQ 종합",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^IXIC",
        known_min_date="1971-02-05",
    ),
    "^NDX": PresetSpec(
        symbol="^NDX",
        name="NASDAQ 100",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^NDX",
        dukascopy_instrument="USATECHIDXUSD",
        dukascopy_point_scale=1000.0,
        dukascopy_start_year=2011,
        known_min_date="1985-10-01",
    ),
    "^KS11": PresetSpec(
        symbol="^KS11",
        name="KOSPI",
        market="KR",
        timezone="Asia/Seoul",
        is_preset=True,
        yahoo_symbol="^KS11",
        stooq_symbol="^kospi",
        known_min_date="1980-01-04",
    ),
}


def list_presets() -> list[PresetSpec]:
    return list(_PRESETS.values())


def get_symbol_spec(symbol: str) -> PresetSpec:
    cleaned = symbol.strip().upper()
    if cleaned in _PRESETS:
        return _PRESETS[cleaned]
    is_kr = cleaned.endswith(".KS") or cleaned.endswith(".KQ") or cleaned == "KS11"
    if cleaned == "KS11":
        return _PRESETS["^KS11"]
    return PresetSpec(
        symbol=cleaned,
        name=cleaned,
        market="KR" if is_kr else "US",
        timezone="Asia/Seoul" if is_kr else "America/New_York",
        is_preset=False,
        yahoo_symbol=cleaned,
    )
```

```python
# backend/app/providers/base.py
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
```

```python
# backend/app/storage/cache.py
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
```

- [ ] **Step 6: Run tests to verify pass**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_cache_and_presets.py -v
```
Expected: 5 passed.

- [ ] **Step 7: Commit**

```powershell
git add -- .gitignore backend/pyproject.toml backend/app backend/tests/test_cache_and_presets.py
git commit -m "feat(backend): scaffold project, models, presets, and Parquet cache store"
```

---

### Task 2: Deterministic Daily OHLC → 6 Hourly Bars Interpolator

**Files:**
- Create: `backend/app/services/__init__.py`
- Create: `backend/app/services/interpolator.py`
- Test: `backend/tests/test_interpolator.py`

**Interfaces:**
- Consumes: `PresetSpec` timezone (`America/New_York` or `Asia/Seoul`)
- Produces:
  - `interpolate_daily_bar(symbol: str, date_str: str, open_p: float, high_p: float, low_p: float, close_p: float, volume: float, timezone: str) -> list[dict]`
  - `interpolate_daily_df(symbol: str, daily_df: pd.DataFrame, timezone: str, source_tag: str = "interpolated") -> pd.DataFrame` returning columns `["time", "date", "open", "high", "low", "close", "volume", "source"]`

- [ ] **Step 1: Write the failing test `backend/tests/test_interpolator.py`**

```python
import pandas as pd
import pytest
from datetime import datetime
from zoneinfo import ZoneInfo

from app.services.interpolator import interpolate_daily_bar, interpolate_daily_df


@pytest.mark.parametrize(
    "o,h,l,c,v",
    [
        (100.0, 110.0, 95.0, 108.0, 600000.0),   # bullish
        (108.0, 112.0, 94.0, 97.0, 800000.0),    # bearish
        (100.0, 105.0, 95.0, 100.0, 500000.0),   # doji
        (100.0, 100.0, 100.0, 100.0, 0.0),       # flat bar, zero volume
        (17.66, 17.66, 17.66, 17.66, 12345.0),   # 1927-style flat bar
    ],
)
def test_interpolator_preserves_exact_ohlcv_invariants(o, h, l, c, v):
    bars = interpolate_daily_bar("^GSPC", "2008-09-15", o, h, l, c, v, "America/New_York")
    assert len(bars) == 6
    assert bars[0]["open"] == pytest.approx(o, rel=1e-9, abs=1e-9)
    assert bars[-1]["close"] == pytest.approx(c, rel=1e-9, abs=1e-9)
    assert max(b["high"] for b in bars) == pytest.approx(h, rel=1e-9, abs=1e-9)
    assert min(b["low"] for b in bars) == pytest.approx(l, rel=1e-9, abs=1e-9)
    assert sum(b["volume"] for b in bars) == pytest.approx(v, rel=1e-6, abs=1e-6)

    for i, b in enumerate(bars):
        assert b["low"] <= min(b["open"], b["close"]) + 1e-9
        assert b["high"] >= max(b["open"], b["close"]) - 1e-9
        if i > 0:
            assert b["time"] > bars[i - 1]["time"]
            assert b["open"] == pytest.approx(bars[i - 1]["close"], rel=1e-9, abs=1e-9)


def test_interpolator_is_deterministic_per_symbol_and_date():
    run1 = interpolate_daily_bar("^GSPC", "2020-03-09", 2863.89, 2863.89, 2734.43, 2746.56, 1000.0, "America/New_York")
    run2 = interpolate_daily_bar("^GSPC", "2020-03-09", 2863.89, 2863.89, 2734.43, 2746.56, 1000.0, "America/New_York")
    assert run1 == run2


def test_interpolator_session_timestamps_for_us_and_kr():
    us_bars = interpolate_daily_bar("^GSPC", "2024-01-02", 100, 105, 99, 103, 100, "America/New_York")
    us_hours = [datetime.fromtimestamp(b["time"], ZoneInfo("America/New_York")).strftime("%H:%M") for b in us_bars]
    assert us_hours == ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30"]

    kr_bars = interpolate_daily_bar("^KS11", "2024-01-02", 2600, 2650, 2590, 2640, 100, "Asia/Seoul")
    kr_hours = [datetime.fromtimestamp(b["time"], ZoneInfo("Asia/Seoul")).strftime("%H:%M") for b in kr_bars]
    assert kr_hours == ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00"]


def test_interpolate_daily_df_builds_sorted_dataframe():
    daily = pd.DataFrame(
        {
            "date": ["2024-01-02", "2024-01-03"],
            "open": [100.0, 103.0],
            "high": [105.0, 107.0],
            "low": [98.0, 101.0],
            "close": [103.0, 102.0],
            "volume": [1000.0, 1200.0],
        }
    )
    out = interpolate_daily_df("^GSPC", daily, "America/New_York")
    assert len(out) == 12
    assert list(out["source"].unique()) == ["interpolated"]
    assert out["time"].is_monotonic_increasing
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_interpolator.py -v
```
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services'`.

- [ ] **Step 3: Implement `backend/app/services/interpolator.py`**

```python
# backend/app/services/interpolator.py
import hashlib
import random
from datetime import datetime
from zoneinfo import ZoneInfo
import pandas as pd

US_SESSION_SLOTS = [(9, 30), (10, 30), (11, 30), (12, 30), (13, 30), (14, 30)]
KR_SESSION_SLOTS = [(9, 0), (10, 0), (11, 0), (12, 0), (13, 0), (14, 0)]
U_VOLUME_WEIGHTS = (0.24, 0.16, 0.12, 0.12, 0.15, 0.21)


def _session_timestamps(date_str: str, timezone: str) -> list[int]:
    tz = ZoneInfo(timezone)
    slots = KR_SESSION_SLOTS if timezone == "Asia/Seoul" else US_SESSION_SLOTS
    year, month, day = (int(part) for part in date_str.split("-"))
    return [int(datetime(year, month, day, h, m, tzinfo=tz).timestamp()) for h, m in slots]


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def interpolate_daily_bar(
    symbol: str,
    date_str: str,
    open_p: float,
    high_p: float,
    low_p: float,
    close_p: float,
    volume: float,
    timezone: str,
) -> list[dict]:
    """Deterministically decompose 1 daily OHLCV bar into 6 hourly session bars with exact OHLCV invariants."""
    o = float(open_p)
    h = max(float(high_p), o, float(close_p))
    l = min(float(low_p), o, float(close_p))
    c = float(close_p)
    v = max(0.0, float(volume))
    timestamps = _session_timestamps(date_str, timezone)

    digest = hashlib.sha256(f"{symbol.upper()}:{date_str}".encode("utf-8")).digest()
    rng = random.Random(int.from_bytes(digest[:8], "big"))

    span = h - l
    if span <= 1e-12:
        return [
            {
                "time": timestamps[i],
                "date": date_str,
                "open": o,
                "high": o,
                "low": o,
                "close": o,
                "volume": v * U_VOLUME_WEIGHTS[i],
            }
            for i in range(6)
        ]

    # Pick deterministic slots for daily extreme placement:
    # Bullish/doji: visit low early (slot 1 or 2), high later (slot 3 or 4).
    # Bearish: visit high early (slot 1 or 2), low later (slot 3 or 4).
    early_slot = rng.choice([1, 2])
    late_slot = rng.choice([3, 4])
    bullish = c >= o
    low_slot = early_slot if bullish else late_slot
    high_slot = late_slot if bullish else early_slot

    # Build 7 boundary prices p[0..6] where p[0] = O and p[6] = C
    anchors: dict[int, float] = {0: o, 6: c}
    # Put closing price near extreme at the chosen extreme slot boundary so candles flow naturally
    anchors[low_slot] = _clamp(l + span * rng.uniform(0.05, 0.22), l, h)
    anchors[high_slot] = _clamp(h - span * rng.uniform(0.05, 0.22), l, h)

    known_indices = sorted(anchors.keys())
    points = [0.0] * 7
    for idx in known_indices:
        points[idx] = anchors[idx]

    for left, right in zip(known_indices[:-1], known_indices[1:]):
        for k in range(left + 1, right):
            t = (k - left) / (right - left)
            interp = points[left] + (points[right] - points[left]) * t
            jitter = rng.uniform(-0.12, 0.12) * span
            points[k] = _clamp(interp + jitter, l, h)

    bars: list[dict] = []
    for i in range(6):
        bo = points[i]
        bc = points[i + 1]
        body_hi = max(bo, bc)
        body_lo = min(bo, bc)

        wick_up = rng.uniform(0.02, 0.15) * span
        wick_dn = rng.uniform(0.02, 0.15) * span
        bh = _clamp(body_hi + wick_up, body_hi, h)
        bl = _clamp(body_lo - wick_dn, l, body_lo)

        if i == high_slot:
            bh = h
        if i == low_slot:
            bl = l

        bars.append(
            {
                "time": timestamps[i],
                "date": date_str,
                "open": round(bo, 6),
                "high": round(bh, 6),
                "low": round(bl, 6),
                "close": round(bc, 6),
                "volume": round(v * U_VOLUME_WEIGHTS[i], 4),
            }
        )

    # Guarantee exact boundary & extreme equality after rounding
    bars[0]["open"] = o
    bars[-1]["close"] = c
    for i in range(1, 6):
        bars[i]["open"] = bars[i - 1]["close"]
    for b in bars:
        b["high"] = max(b["high"], b["open"], b["close"])
        b["low"] = min(b["low"], b["open"], b["close"])
    bars[high_slot]["high"] = h
    bars[low_slot]["low"] = l
    for b in bars:
        b["high"] = min(b["high"], h)
        b["low"] = max(b["low"], l)
    return bars


def interpolate_daily_df(
    symbol: str,
    daily_df: pd.DataFrame,
    timezone: str,
    source_tag: str = "interpolated",
) -> pd.DataFrame:
    if daily_df is None or daily_df.empty:
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume", "source"])
    rows: list[dict] = []
    for row in daily_df.itertuples(index=False):
        bar_list = interpolate_daily_bar(
            symbol=symbol,
            date_str=str(row.date),
            open_p=float(row.open),
            high_p=float(row.high),
            low_p=float(row.low),
            close_p=float(row.close),
            volume=float(getattr(row, "volume", 0.0)),
            timezone=timezone,
        )
        for b in bar_list:
            b["source"] = source_tag
            rows.append(b)
    return pd.DataFrame(rows)
```

- [ ] **Step 4: Run tests to verify pass**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_interpolator.py -v
```
Expected: 8 passed.

- [ ] **Step 5: Commit**

```powershell
git add -- backend/app/services backend/tests/test_interpolator.py
git commit -m "feat(backend): add deterministic daily-to-hourly OHLCV interpolator"
```

---

### Task 3: Local CSV/Parquet Upload Provider

**Files:**
- Create: `backend/app/providers/local_file.py`
- Test: `backend/tests/test_local_file.py`

**Interfaces:**
- Consumes: `safe_symbol` from `app.storage.cache`, `normalize_ohlcv_df` from `app.providers.base`
- Produces:
  - `LocalFileValidationError(ValueError)`
  - `LocalFileProvider(local_dir: Path)`:
    - `save_upload(symbol: str, filename: str, content: bytes, timezone: str) -> dict` (`granularity`, `rows_imported`, `from_date`, `to_date`)
    - `load_hourly(symbol: str) -> pd.DataFrame | None` (columns: `time, date, open, high, low, close, volume`)
    - `load_daily(symbol: str) -> pd.DataFrame | None` (columns: `date, open, high, low, close, volume`)
    - `has_local_data(symbol: str) -> bool`
    - `list_local_symbols() -> list[str]`

- [ ] **Step 1: Write the failing test `backend/tests/test_local_file.py`**

```python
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
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_local_file.py -v
```
Expected: FAIL with `ModuleNotFoundError: No module named 'app.providers.local_file'`.

- [ ] **Step 3: Implement `backend/app/providers/local_file.py`**

```python
# backend/app/providers/local_file.py
import io
import json
from pathlib import Path
from typing import Literal
import pandas as pd

from app.storage.cache import safe_symbol

TIME_ALIASES = {"timestamp", "datetime", "date", "time"}
OPEN_ALIASES = {"open", "o"}
HIGH_ALIASES = {"high", "h"}
LOW_ALIASES = {"low", "l"}
CLOSE_ALIASES = {"close", "c"}
VOLUME_ALIASES = {"volume", "vol", "v"}


class LocalFileValidationError(ValueError):
    """Raised when an uploaded CSV/Parquet file fails OHLCV schema validation."""


def _find_col(col_map: dict[str, str], aliases: set[str]) -> str | None:
    for normalized, original in col_map.items():
        if normalized in aliases:
            return original
    return None


class LocalFileProvider:
    def __init__(self, local_dir: Path) -> None:
        self.local_dir = local_dir

    def _symbol_dir(self, symbol: str) -> Path:
        return self.local_dir / safe_symbol(symbol)

    def _manifest_path(self, symbol: str) -> Path:
        return self._symbol_dir(symbol) / "manifest.json"

    def save_upload(
        self,
        symbol: str,
        filename: str,
        content: bytes,
        timezone: str,
    ) -> dict:
        ext = Path(filename).suffix.lower()
        if ext not in {".csv", ".parquet"}:
            raise LocalFileValidationError("지원하지 않는 파일 형식입니다. (.csv 또는 .parquet만 지원)")
        if len(content) > 50 * 1024 * 1024:
            raise LocalFileValidationError("파일 크기는 50MB를 초과할 수 없습니다.")

        try:
            raw_df = (
                pd.read_csv(io.BytesIO(content))
                if ext == ".csv"
                else pd.read_parquet(io.BytesIO(content))
            )
        except Exception as exc:
            raise LocalFileValidationError(f"파일을 읽을 수 없습니다: {exc}") from exc

        if raw_df.empty:
            raise LocalFileValidationError("파일에 데이터 행이 없습니다.")

        col_map = {str(c).strip().lower(): str(c) for c in raw_df.columns}
        t_col = _find_col(col_map, TIME_ALIASES)
        o_col = _find_col(col_map, OPEN_ALIASES)
        h_col = _find_col(col_map, HIGH_ALIASES)
        l_col = _find_col(col_map, LOW_ALIASES)
        c_col = _find_col(col_map, CLOSE_ALIASES)
        v_col = _find_col(col_map, VOLUME_ALIASES)

        missing = [
            name
            for name, col in (
                ("date/time", t_col),
                ("open", o_col),
                ("high", h_col),
                ("low", l_col),
                ("close", c_col),
            )
            if col is None
        ]
        if missing:
            raise LocalFileValidationError(f"필수 컬럼이 누락되었습니다: {', '.join(missing)}")

        df = pd.DataFrame(
            {
                "raw_time": raw_df[t_col],
                "open": pd.to_numeric(raw_df[o_col], errors="coerce"),
                "high": pd.to_numeric(raw_df[h_col], errors="coerce"),
                "low": pd.to_numeric(raw_df[l_col], errors="coerce"),
                "close": pd.to_numeric(raw_df[c_col], errors="coerce"),
                "volume": pd.to_numeric(raw_df[v_col], errors="coerce").fillna(0.0) if v_col else 0.0,
            }
        )

        if df[["open", "high", "low", "close"]].isna().any().any():
            raise LocalFileValidationError("OHLC 값에 숫자가 아닌 값이 포함되어 있습니다.")
        if (df[["open", "high", "low", "close"]] <= 0).any().any():
            raise LocalFileValidationError("OHLC 가격은 0보다 커야 합니다.")
        if (df["high"] < df["low"]).any():
            raise LocalFileValidationError("high 값이 low 값보다 작은 행이 존재합니다.")

        # Parse timestamps (support Unix seconds, Unix ms, or ISO datetime strings)
        if pd.api.types.is_numeric_dtype(df["raw_time"]):
            median_val = float(df["raw_time"].median())
            unit = "ms" if median_val > 1e11 else "s"
            parsed_ts = pd.to_datetime(df["raw_time"], unit=unit, utc=True, errors="coerce")
        else:
            parsed_ts = pd.to_datetime(df["raw_time"], errors="coerce")
            if parsed_ts.isna().any():
                raise LocalFileValidationError("날짜/시간 컬럼을 파싱할 수 없는 행이 있습니다.")
            if parsed_ts.dt.tz is None:
                parsed_ts = parsed_ts.dt.tz_localize(timezone, nonexistent="shift_forward", ambiguous="NaT")
                parsed_ts = parsed_ts.ffill().dt.tz_convert("UTC")
            else:
                parsed_ts = parsed_ts.dt.tz_convert("UTC")

        if parsed_ts.isna().any():
            raise LocalFileValidationError("날짜/시간 컬럼을 파싱할 수 없는 행이 있습니다.")

        df["time"] = (parsed_ts.astype("int64") // 10**9).astype("int64")
        local_ts = parsed_ts.dt.tz_convert(timezone)
        df["date"] = local_ts.dt.strftime("%Y-%m-%d")
        df = df.sort_values("time").drop_duplicates(subset=["time"], keep="last").reset_index(drop=True)

        granularity: Literal["hourly", "daily"] = "daily"
        if len(df) >= 2:
            median_delta_sec = float(df["time"].diff().dropna().median())
            if median_delta_sec < 12 * 3600:
                granularity = "hourly"

        sym_clean = symbol.strip().upper()
        sym_dir = self._symbol_dir(sym_clean)
        sym_dir.mkdir(parents=True, exist_ok=True)

        if granularity == "hourly":
            out_df = df[["time", "date", "open", "high", "low", "close", "volume"]]
            out_df.to_parquet(sym_dir / "hourly.parquet", index=False)
        else:
            out_df = df[["date", "open", "high", "low", "close", "volume"]].drop_duplicates(
                subset=["date"], keep="last"
            )
            out_df.to_parquet(sym_dir / "daily.parquet", index=False)

        manifest = self._read_manifest(sym_clean) or {"symbol": sym_clean}
        manifest[f"{granularity}_from"] = str(out_df["date"].iloc[0])
        manifest[f"{granularity}_to"] = str(out_df["date"].iloc[-1])
        manifest[f"{granularity}_rows"] = int(len(out_df))
        self._manifest_path(sym_clean).write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        return {
            "symbol": sym_clean,
            "granularity": granularity,
            "rows_imported": int(len(out_df)),
            "from_date": str(out_df["date"].iloc[0]),
            "to_date": str(out_df["date"].iloc[-1]),
        }

    def _read_manifest(self, symbol: str) -> dict | None:
        path = self._manifest_path(symbol)
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def load_hourly(self, symbol: str) -> pd.DataFrame | None:
        path = self._symbol_dir(symbol) / "hourly.parquet"
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def load_daily(self, symbol: str) -> pd.DataFrame | None:
        path = self._symbol_dir(symbol) / "daily.parquet"
        if not path.exists():
            return None
        return pd.read_parquet(path)

    def has_local_data(self, symbol: str) -> bool:
        sym_dir = self._symbol_dir(symbol)
        return (sym_dir / "hourly.parquet").exists() or (sym_dir / "daily.parquet").exists()

    def list_local_symbols(self) -> list[str]:
        if not self.local_dir.exists():
            return []
        symbols: list[str] = []
        for entry in sorted(self.local_dir.iterdir()):
            manifest_path = entry / "manifest.json"
            if manifest_path.exists():
                data = json.loads(manifest_path.read_text(encoding="utf-8"))
                if "symbol" in data:
                    symbols.append(str(data["symbol"]))
        return symbols
```

- [ ] **Step 4: Run tests to verify pass**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_local_file.py -v
```
Expected: 4 passed.

- [ ] **Step 5: Commit**

```powershell
git add -- backend/app/providers/local_file.py backend/tests/test_local_file.py
git commit -m "feat(backend): add local CSV/Parquet upload provider with schema validation"
```

---

### Task 4: External Market Data Providers (Yahoo, Stooq, Dukascopy)

**Files:**
- Create: `backend/app/providers/yahoo.py`
- Create: `backend/app/providers/stooq.py`
- Create: `backend/app/providers/dukascopy.py`
- Test: `backend/tests/test_providers.py`

**Interfaces:**
- Consumes: `normalize_ohlcv_df` from `app.providers.base`, `PresetSpec` from `app.providers.presets`
- Produces:
  - `YahooProvider()`:
    - `fetch_daily(yahoo_symbol: str, start_date: str | None = None) -> pd.DataFrame` (columns: `date, open, high, low, close, volume`)
    - `fetch_hourly_recent(yahoo_symbol: str, timezone: str) -> pd.DataFrame` (columns: `time, date, open, high, low, close, volume`)
  - `StooqProvider(timeout_sec: float = 8.0)`:
    - `fetch_daily(stooq_symbol: str) -> pd.DataFrame` (columns: `date, open, high, low, close, volume`)
  - `DukascopyProvider(timeout_sec: float = 8.0)`:
    - `decode_bi5_hourly(raw_lzma: bytes, year: int, month: int, point_scale: float) -> pd.DataFrame`
    - `fetch_hourly_year(instrument: str, year: int, point_scale: float, timezone: str = "America/New_York") -> pd.DataFrame` (filtered to US regular session `09:30–15:59` ET)

- [ ] **Step 1: Write the failing test `backend/tests/test_providers.py`**

```python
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
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_providers.py -v
```
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Implement `stooq.py`, `yahoo.py`, and `dukascopy.py`**

```python
# backend/app/providers/stooq.py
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
```

```python
# backend/app/providers/yahoo.py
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
                "time": (idx.astype("int64") // 10**9).astype("int64"),
                "date": local_idx.strftime("%Y-%m-%d"),
                "open": hist["Open"].values,
                "high": hist["High"].values,
                "low": hist["Low"].values,
                "close": hist["Close"].values,
                "volume": hist["Volume"].values if "Volume" in hist.columns else 0.0,
            }
        )
        return normalize_ohlcv_df(df, time_col="time")
```

```python
# backend/app/providers/dukascopy.py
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
        weekday_mask = local_ts.dt.dayofweek < 5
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
```

- [ ] **Step 4: Run tests to verify pass**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_providers.py -v
```
Expected: 3 passed.

- [ ] **Step 5: Commit**

```powershell
git add -- backend/app/providers/stooq.py backend/app/providers/yahoo.py backend/app/providers/dukascopy.py backend/tests/test_providers.py
git commit -m "feat(backend): add Yahoo, Stooq, and Dukascopy market data providers"
```

---

### Task 5: 3-Tier MarketDataResolver (Priority Merge, Spot Normalization & Trading-Day Chunking)

**Files:**
- Create: `backend/app/services/resolver.py`
- Test: `backend/tests/test_resolver.py`

**Interfaces:**
- Consumes: `ParquetCacheStore`, `LocalFileProvider`, `YahooProvider`, `StooqProvider`, `DukascopyProvider`, `interpolate_daily_df`, `get_symbol_spec`, `list_presets`, models from `app.models`
- Produces:
  - `SymbolNotFoundError(Exception)`, `InvalidDateRangeError(Exception)`
  - `MarketDataResolver(cache, local_provider, yahoo_provider, stooq_provider, dukascopy_provider)`:
    - `list_symbols() -> list[SymbolInfo]`
    - `get_overview(symbol: str) -> OverviewResponse`
    - `get_replay_bars(symbol: str, start: str, end: str | None = None, context_days: int = 60, cursor: str | None = None, limit_bars: int = 1500) -> ReplayBarsResponse`

- [ ] **Step 1: Write the failing test `backend/tests/test_resolver.py`**

```python
from pathlib import Path
import pandas as pd
import pytest

from app.providers.local_file import LocalFileProvider
from app.services.resolver import MarketDataResolver, InvalidDateRangeError, SymbolNotFoundError
from app.storage.cache import ParquetCacheStore


class StubYahoo:
    def __init__(self, daily_df: pd.DataFrame, hourly_df: pd.DataFrame | None = None):
        self.daily_df = daily_df
        self.hourly_df = hourly_df if hourly_df is not None else pd.DataFrame(
            columns=["time", "date", "open", "high", "low", "close", "volume"]
        )

    def fetch_daily(self, sym: str, start_date=None) -> pd.DataFrame:
        return self.daily_df.copy()

    def fetch_hourly_recent(self, sym: str, timezone: str) -> pd.DataFrame:
        return self.hourly_df.copy()


class StubStooq:
    def __init__(self, daily_df: pd.DataFrame | None = None):
        self.daily_df = daily_df if daily_df is not None else pd.DataFrame(
            columns=["date", "open", "high", "low", "close", "volume"]
        )

    def fetch_daily(self, sym: str) -> pd.DataFrame:
        return self.daily_df.copy()


class StubDukascopy:
    def __init__(self, hourly_by_year: dict[int, pd.DataFrame] | None = None):
        self.hourly_by_year = hourly_by_year or {}

    def fetch_hourly_year(self, instrument: str, year: int, point_scale: float = 1000.0, timezone: str = "America/New_York"):
        return self.hourly_by_year.get(
            year, pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        ).copy()


def _make_daily():
    return pd.DataFrame(
        {
            "date": ["2020-01-02", "2020-01-03", "2020-01-06", "2020-01-07"],
            "open": [3240.0, 3226.0, 3217.0, 3241.0],
            "high": [3258.0, 3246.0, 3246.0, 3244.0],
            "low": [3235.0, 3222.0, 3214.0, 3232.0],
            "close": [3257.0, 3234.0, 3246.0, 3237.0],
            "volume": [1000.0, 1100.0, 1200.0, 1300.0],
        }
    )


def test_resolver_merges_three_tiers_and_normalizes_dukascopy_close(tmp_path: Path):
    cache = ParquetCacheStore(tmp_path / "cache")
    local = LocalFileProvider(tmp_path / "local")

    # Local hourly covers 2020-01-07 (Priority 1)
    local_csv = (
        "datetime,open,high,low,close,volume\n"
        "2020-01-07 09:30:00,3241,3243,3235,3239,100\n"
        "2020-01-07 10:30:00,3239,3242,3232,3237,100\n"
    ).encode("utf-8")
    local.save_upload("^GSPC", "override.csv", local_csv, "America/New_York")

    # Dukascopy covers 2020-01-06 with 10x shifted CFD price (Priority 2, normalized to spot close 3246.0)
    duka_2020 = pd.DataFrame(
        {
            "time": [1578321000, 1578324600],  # 2020-01-06 09:30, 10:30 ET
            "date": ["2020-01-06", "2020-01-06"],
            "open": [3220.0, 3230.0],
            "high": [3235.0, 3260.0],
            "low": [3210.0, 3225.0],
            "close": [3230.0, 3250.0],  # spot close is 3246.0 -> factor = 3246/3250
            "volume": [10.0, 20.0],
        }
    )

    resolver = MarketDataResolver(
        cache=cache,
        local_provider=local,
        yahoo_provider=StubYahoo(_make_daily()),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy({2020: duka_2020}),
    )

    resp = resolver.get_replay_bars("^GSPC", start="2020-01-03", end="2020-01-07", context_days=1, limit_bars=100)
    # 2020-01-02 (context, 6 interpolated) + 2020-01-03 (6 interpolated) + 2020-01-06 (2 dukascopy) + 2020-01-07 (2 local)
    assert len(resp.bars) == 16
    assert sum(1 for b in resp.bars if b.is_context) == 6

    sources_by_idx = [b.source for b in resp.bars]
    assert sources_by_idx[:12] == ["interpolated"] * 12
    assert sources_by_idx[12:14] == ["dukascopy"] * 2
    assert sources_by_idx[14:16] == ["local"] * 2

    # Dukascopy last bar on 2020-01-06 must align exactly to spot daily close 3246.0
    assert resp.bars[13].close == pytest.approx(3246.0, rel=1e-6)
    # Timestamps strictly ascending
    times = [b.time for b in resp.bars]
    assert times == sorted(set(times))


def test_resolver_chunk_pagination_aligns_on_trading_days(tmp_path: Path):
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=LocalFileProvider(tmp_path / "local"),
        yahoo_provider=StubYahoo(_make_daily()),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )

    page1 = resolver.get_replay_bars("^GSPC", start="2020-01-02", end="2020-01-07", context_days=0, limit_bars=10)
    # 10 bars requested -> fits 2 full trading days = 12 bars (aligned to day boundary), next_cursor = 2020-01-06
    assert len(page1.bars) == 12
    assert page1.has_more is True
    assert page1.next_cursor == "2020-01-06"

    page2 = resolver.get_replay_bars(
        "^GSPC", start="2020-01-02", end="2020-01-07", context_days=0, cursor=page1.next_cursor, limit_bars=10
    )
    assert len(page2.bars) == 12
    assert page2.has_more is False
    assert page2.next_cursor is None
    assert page2.bars[0].time > page1.bars[-1].time


def test_resolver_rejects_invalid_range_and_unknown_symbol(tmp_path: Path):
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=LocalFileProvider(tmp_path / "local"),
        yahoo_provider=StubYahoo(pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])),
        stooq_provider=StubStooq(),
        dukascopy_provider=StubDukascopy(),
    )
    with pytest.raises(InvalidDateRangeError):
        resolver.get_replay_bars("^GSPC", start="2024-05-01", end="2024-01-01")
    with pytest.raises(SymbolNotFoundError):
        resolver.get_overview("NO_SUCH_TICKER_XYZ")
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_resolver.py -v
```
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.resolver'`.

- [ ] **Step 3: Implement `backend/app/services/resolver.py`**

```python
# backend/app/services/resolver.py
from datetime import date, datetime, timedelta, timezone as dt_timezone
import pandas as pd

from app.models import (
    CoverageSegment,
    DailyBar,
    DataSourceTag,
    OverviewResponse,
    ReplayBar,
    ReplayBarsResponse,
    SymbolInfo,
)
from app.providers.base import normalize_ohlcv_df
from app.providers.dukascopy import DukascopyProvider
from app.providers.local_file import LocalFileProvider
from app.providers.presets import PresetSpec, get_symbol_spec, list_presets
from app.providers.stooq import StooqProvider
from app.providers.yahoo import YahooProvider
from app.services.interpolator import interpolate_daily_df
from app.storage.cache import ParquetCacheStore


class SymbolNotFoundError(Exception):
    pass


class InvalidDateRangeError(Exception):
    pass


class MarketDataResolver:
    def __init__(
        self,
        cache: ParquetCacheStore,
        local_provider: LocalFileProvider,
        yahoo_provider: YahooProvider,
        stooq_provider: StooqProvider,
        dukascopy_provider: DukascopyProvider,
    ) -> None:
        self.cache = cache
        self.local = local_provider
        self.yahoo = yahoo_provider
        self.stooq = stooq_provider
        self.dukascopy = dukascopy_provider

    def list_symbols(self) -> list[SymbolInfo]:
        seen: set[str] = set()
        result: list[SymbolInfo] = []

        for spec in list_presets():
            seen.add(spec.symbol)
            cached = self.cache.read_daily(spec.symbol)
            min_d = str(cached["date"].iloc[0]) if cached is not None and not cached.empty else spec.known_min_date
            max_d = str(cached["date"].iloc[-1]) if cached is not None and not cached.empty else None
            result.append(
                SymbolInfo(
                    symbol=spec.symbol,
                    name=spec.name,
                    market=spec.market,
                    timezone=spec.timezone,
                    is_preset=True,
                    has_local_data=self.local.has_local_data(spec.symbol),
                    min_date=min_d,
                    max_date=max_d,
                )
            )

        for sym in self.local.list_local_symbols():
            if sym in seen:
                continue
            spec = get_symbol_spec(sym)
            local_d = self.local.load_daily(sym)
            local_h = self.local.load_hourly(sym)
            ref = local_d if local_d is not None and not local_d.empty else local_h
            min_d = str(ref["date"].iloc[0]) if ref is not None and not ref.empty else None
            max_d = str(ref["date"].iloc[-1]) if ref is not None and not ref.empty else None
            result.append(
                SymbolInfo(
                    symbol=spec.symbol,
                    name=spec.name,
                    market=spec.market,
                    timezone=spec.timezone,
                    is_preset=False,
                    has_local_data=True,
                    min_date=min_d,
                    max_date=max_d,
                )
            )
        return result

    def _get_daily_df(self, spec: PresetSpec) -> tuple[pd.DataFrame, str | None]:
        notice: str | None = None
        cached = self.cache.read_daily(spec.symbol)
        today_str = date.today().isoformat()
        stale_cutoff = (date.today() - timedelta(days=2)).isoformat()

        if cached is not None and not cached.empty:
            last_cached = str(cached["date"].iloc[-1])
            if last_cached < stale_cutoff:
                delta = self.yahoo.fetch_daily(spec.yahoo_symbol, start_date=last_cached)
                if not delta.empty:
                    cached = normalize_ohlcv_df(pd.concat([cached, delta], ignore_index=True), time_col="date")
                    self.cache.write_daily(spec.symbol, cached)
            daily_df = cached
        else:
            frames: list[pd.DataFrame] = []
            if spec.stooq_symbol:
                stooq_df = self.stooq.fetch_daily(spec.stooq_symbol)
                if not stooq_df.empty:
                    frames.append(stooq_df)
                else:
                    notice = "Stooq 초장기 데이터에 일시적으로 연결할 수 없어 Yahoo Finance 구간으로 표시합니다."
            yahoo_df = self.yahoo.fetch_daily(spec.yahoo_symbol)
            if not yahoo_df.empty:
                frames.append(yahoo_df)
            if frames:
                daily_df = normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="date")
                self.cache.write_daily(spec.symbol, daily_df)
            else:
                daily_df = pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        # Priority 1: Local daily overrides cached/remote daily dates
        local_daily = self.local.load_daily(spec.symbol)
        if local_daily is not None and not local_daily.empty:
            if daily_df.empty:
                daily_df = normalize_ohlcv_df(local_daily, time_col="date")
            else:
                daily_df = normalize_ohlcv_df(
                    pd.concat([daily_df, local_daily], ignore_index=True), time_col="date"
                )

        # Fallback: derive daily from local hourly if no daily source exists
        if daily_df.empty:
            local_h = self.local.load_hourly(spec.symbol)
            if local_h is not None and not local_h.empty:
                agg = (
                    local_h.groupby("date", as_index=False)
                    .agg(
                        open=("open", "first"),
                        high=("high", "max"),
                        low=("low", "min"),
                        close=("close", "last"),
                        volume=("volume", "sum"),
                    )
                )
                daily_df = normalize_ohlcv_df(agg, time_col="date")

        if daily_df.empty:
            raise SymbolNotFoundError(f"심볼 '{spec.symbol}'의 시장 데이터를 찾을 수 없습니다.")

        return daily_df[daily_df["date"] <= today_str].reset_index(drop=True), notice

    def _build_coverage(self, spec: PresetSpec, daily_df: pd.DataFrame) -> list[CoverageSegment]:
        min_d = str(daily_df["date"].iloc[0])
        max_d = str(daily_df["date"].iloc[-1])
        segments: list[CoverageSegment] = []

        local_h = self.local.load_hourly(spec.symbol)
        if spec.dukascopy_instrument and spec.dukascopy_start_year:
            duka_start = f"{spec.dukascopy_start_year}-09-19"
            if min_d < duka_start <= max_d:
                segments.append(CoverageSegment(from_date=min_d, to_date=duka_start, source="interpolated"))
                segments.append(CoverageSegment(from_date=duka_start, to_date=max_d, source="dukascopy"))
            else:
                segments.append(CoverageSegment(from_date=min_d, to_date=max_d, source="interpolated"))
        else:
            yahoo_1h_start = (date.today() - timedelta(days=720)).isoformat()
            if min_d < yahoo_1h_start <= max_d:
                segments.append(CoverageSegment(from_date=min_d, to_date=yahoo_1h_start, source="interpolated"))
                segments.append(CoverageSegment(from_date=yahoo_1h_start, to_date=max_d, source="yahoo_1h"))
            else:
                segments.append(CoverageSegment(from_date=min_d, to_date=max_d, source="yahoo_1h"))

        if local_h is not None and not local_h.empty:
            segments.append(
                CoverageSegment(
                    from_date=str(local_h["date"].iloc[0]),
                    to_date=str(local_h["date"].iloc[-1]),
                    source="local",
                )
            )
        return segments

    def get_overview(self, symbol: str) -> OverviewResponse:
        spec = get_symbol_spec(symbol)
        daily_df, notice = self._get_daily_df(spec)
        bars = [
            DailyBar(
                time=str(r.date),
                open=float(r.open),
                high=float(r.high),
                low=float(r.low),
                close=float(r.close),
                volume=float(r.volume),
            )
            for r in daily_df.itertuples(index=False)
        ]
        return OverviewResponse(
            symbol=spec.symbol,
            name=spec.name,
            market=spec.market,
            timezone=spec.timezone,
            min_date=bars[0].time,
            max_date=bars[-1].time,
            bars=bars,
            coverage=self._build_coverage(spec, daily_df),
            notice=notice,
        )

    def _get_dukascopy_for_years(self, spec: PresetSpec, years: set[int]) -> pd.DataFrame:
        if not spec.dukascopy_instrument or not spec.dukascopy_start_year:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        now_year = datetime.now(dt_timezone.utc).year
        frames: list[pd.DataFrame] = []
        for year in sorted(years):
            if year < spec.dukascopy_start_year:
                continue
            cached = self.cache.read_hourly_year("dukascopy", spec.symbol, year)
            cache_path = self.cache.hourly_year_path("dukascopy", spec.symbol, year)
            is_fresh = False
            if cached is not None:
                if year < now_year:
                    is_fresh = True
                else:
                    age_sec = datetime.now().timestamp() - cache_path.stat().st_mtime
                    is_fresh = age_sec < 24 * 3600
            if is_fresh and cached is not None:
                if not cached.empty:
                    frames.append(cached)
                continue
            fetched = self.dukascopy.fetch_hourly_year(
                spec.dukascopy_instrument,
                year=year,
                point_scale=spec.dukascopy_point_scale,
                timezone=spec.timezone,
            )
            if not fetched.empty:
                self.cache.write_hourly_year("dukascopy", spec.symbol, year, fetched)
                frames.append(fetched)
        if not frames:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        return normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="time")

    def _get_yahoo_1h_cached(self, spec: PresetSpec) -> pd.DataFrame:
        now_year = datetime.now(dt_timezone.utc).year
        cache_path = self.cache.hourly_year_path("yahoo_1h", spec.symbol, now_year)
        cached = self.cache.read_hourly_year("yahoo_1h", spec.symbol, now_year)
        if cached is not None and cache_path.exists():
            age_sec = datetime.now().timestamp() - cache_path.stat().st_mtime
            if age_sec < 24 * 3600:
                return cached
        fetched = self.yahoo.fetch_hourly_recent(spec.yahoo_symbol, spec.timezone)
        if not fetched.empty:
            self.cache.write_hourly_year("yahoo_1h", spec.symbol, now_year, fetched)
        return fetched

    @staticmethod
    def _scale_dukascopy_to_spot(duka_day: pd.DataFrame, spot_close: float) -> pd.DataFrame:
        out = duka_day.copy()
        last_close = float(out["close"].iloc[-1])
        if last_close > 0 and spot_close > 0:
            factor = spot_close / last_close
            for col in ("open", "high", "low", "close"):
                out[col] = out[col] * factor
        return out

    def get_replay_bars(
        self,
        symbol: str,
        start: str,
        end: str | None = None,
        context_days: int = 60,
        cursor: str | None = None,
        limit_bars: int = 1500,
    ) -> ReplayBarsResponse:
        if end is not None and start > end:
            raise InvalidDateRangeError("시작일은 종료일보다 이후일 수 없습니다.")

        spec = get_symbol_spec(symbol)
        daily_df, _ = self._get_daily_df(spec)
        all_dates = list(daily_df["date"])
        max_avail = all_dates[-1]
        effective_end = min(end, max_avail) if end else max_avail

        if start > max_avail:
            raise InvalidDateRangeError(f"시작일({start})이 가용 최신일({max_avail}) 이후입니다.")

        # Determine trading days in [chunk_start_idx .. end_idx]
        start_idx = int(daily_df["date"].searchsorted(start, side="left"))
        if start_idx >= len(daily_df):
            raise InvalidDateRangeError(f"시작일({start}) 이후 거래 데이터가 없습니다.")
        actual_start_date = all_dates[start_idx]

        end_idx = int(daily_df["date"].searchsorted(effective_end, side="right")) - 1
        if end_idx < start_idx:
            raise InvalidDateRangeError("지정한 구간에 거래일이 없습니다.")

        if cursor is None:
            fetch_start_idx = max(0, start_idx - max(0, context_days))
        else:
            fetch_start_idx = int(daily_df["date"].searchsorted(cursor, side="left"))
            if fetch_start_idx > end_idx:
                return ReplayBarsResponse(
                    symbol=spec.symbol,
                    timezone=spec.timezone,
                    replay_start_time=None,
                    bars=[],
                    next_cursor=None,
                    has_more=False,
                )

        # Trading-day aligned chunk slice (~6 bars/day target)
        target_days = max(1, (limit_bars + 5) // 6)
        chunk_end_idx = min(end_idx, fetch_start_idx + target_days - 1)
        has_more = chunk_end_idx < end_idx
        next_cursor = all_dates[chunk_end_idx + 1] if has_more else None

        chunk_daily = daily_df.iloc[fetch_start_idx : chunk_end_idx + 1].reset_index(drop=True)
        chunk_dates_set = set(chunk_daily["date"])
        chunk_years = {int(d[:4]) for d in chunk_dates_set}

        # Load Priority 1 (local) and Priority 2 (dukascopy / yahoo_1h) only for needed dates
        local_hourly = self.local.load_hourly(spec.symbol)
        local_daily = self.local.load_daily(spec.symbol)
        local_daily_dates = set(local_daily["date"]) if local_daily is not None and not local_daily.empty else set()

        local_h_by_date: dict[str, pd.DataFrame] = {}
        if local_hourly is not None and not local_hourly.empty:
            sub = local_hourly[local_hourly["date"].isin(chunk_dates_set)]
            for d_str, grp in sub.groupby("date"):
                local_h_by_date[str(d_str)] = grp.sort_values("time")

        duka_by_date: dict[str, pd.DataFrame] = {}
        duka_df = self._get_dukascopy_for_years(spec, chunk_years)
        if not duka_df.empty:
            sub = duka_df[duka_df["date"].isin(chunk_dates_set)]
            for d_str, grp in sub.groupby("date"):
                duka_by_date[str(d_str)] = grp.sort_values("time")

        yahoo_cutoff = (date.today() - timedelta(days=730)).isoformat()
        yahoo_by_date: dict[str, pd.DataFrame] = {}
        if any(d >= yahoo_cutoff and d not in local_h_by_date and d not in duka_by_date for d in chunk_dates_set):
            y1h = self._get_yahoo_1h_cached(spec)
            if not y1h.empty:
                sub = y1h[y1h["date"].isin(chunk_dates_set)]
                for d_str, grp in sub.groupby("date"):
                    yahoo_by_date[str(d_str)] = grp.sort_values("time")

        bars: list[ReplayBar] = []
        replay_start_time: int | None = None
        last_time = -1

        for row in chunk_daily.itertuples(index=False):
            d_str = str(row.date)
            is_ctx = cursor is None and d_str < actual_start_date
            day_source: DataSourceTag
            if d_str in local_h_by_date:
                day_df = local_h_by_date[d_str]
                day_source = "local"
            elif d_str in duka_by_date:
                day_df = self._scale_dukascopy_to_spot(duka_by_date[d_str], float(row.close))
                day_source = "dukascopy"
            elif d_str in yahoo_by_date:
                day_df = yahoo_by_date[d_str]
                day_source = "yahoo_1h"
            else:
                tag: DataSourceTag = "local_interpolated" if d_str in local_daily_dates else "interpolated"
                single = pd.DataFrame(
                    [
                        {
                            "date": d_str,
                            "open": row.open,
                            "high": row.high,
                            "low": row.low,
                            "close": row.close,
                            "volume": row.volume,
                        }
                    ]
                )
                day_df = interpolate_daily_df(spec.symbol, single, spec.timezone, source_tag=tag)
                day_source = tag

            for b in day_df.itertuples(index=False):
                t = int(b.time)
                if t <= last_time:
                    continue
                last_time = t
                if not is_ctx and replay_start_time is None:
                    replay_start_time = t
                bars.append(
                    ReplayBar(
                        time=t,
                        open=round(float(b.open), 4),
                        high=round(float(b.high), 4),
                        low=round(float(b.low), 4),
                        close=round(float(b.close), 4),
                        volume=round(float(b.volume), 2),
                        source=day_source,
                        is_context=is_ctx,
                    )
                )

        return ReplayBarsResponse(
            symbol=spec.symbol,
            timezone=spec.timezone,
            replay_start_time=replay_start_time,
            bars=bars,
            next_cursor=next_cursor,
            has_more=has_more,
        )
```

- [ ] **Step 4: Run tests to verify pass**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_resolver.py -v
```
Expected: 3 passed.

- [ ] **Step 5: Commit**

```powershell
git add -- backend/app/services/resolver.py backend/tests/test_resolver.py
git commit -m "feat(backend): add 3-tier MarketDataResolver with spot scaling and day-aligned chunking"
```

---

### Task 6: FastAPI REST API Layer

**Files:**
- Create: `backend/app/api/__init__.py`
- Create: `backend/app/api/routes.py`
- Create: `backend/app/main.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `Settings`, `MarketDataResolver`, `LocalFileProvider`, `LocalFileValidationError`, `SymbolNotFoundError`, `InvalidDateRangeError`, `get_symbol_spec`
- Produces:
  - `create_app(resolver: MarketDataResolver | None = None, local_provider: LocalFileProvider | None = None) -> FastAPI`
  - Endpoints:
    - `GET /api/symbols`
    - `GET /api/symbols/{symbol}/overview`
    - `GET /api/symbols/{symbol}/replay-bars`
    - `POST /api/symbols/{symbol}/upload`

- [ ] **Step 1: Write the failing test `backend/tests/test_api.py`**

```python
from pathlib import Path
import pandas as pd
from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.local_file import LocalFileProvider
from app.services.resolver import MarketDataResolver
from app.storage.cache import ParquetCacheStore


class FakeYahoo:
    def fetch_daily(self, sym: str, start_date=None) -> pd.DataFrame:
        if sym == "BAD_TICKER":
            return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])
        return pd.DataFrame(
            {
                "date": ["2024-01-02", "2024-01-03", "2024-01-04"],
                "open": [100.0, 102.0, 104.0],
                "high": [103.0, 105.0, 107.0],
                "low": [99.0, 101.0, 103.0],
                "close": [102.0, 104.0, 106.0],
                "volume": [1000.0, 1100.0, 1200.0],
            }
        )

    def fetch_hourly_recent(self, sym: str, timezone: str) -> pd.DataFrame:
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


class FakeEmptyProvider:
    def fetch_daily(self, *args, **kwargs):
        return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

    def fetch_hourly_year(self, *args, **kwargs):
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


def _build_client(tmp_path: Path) -> TestClient:
    local = LocalFileProvider(tmp_path / "local")
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=local,
        yahoo_provider=FakeYahoo(),
        stooq_provider=FakeEmptyProvider(),
        dukascopy_provider=FakeEmptyProvider(),
    )
    app = create_app(resolver=resolver, local_provider=local)
    return TestClient(app)


def test_symbols_overview_and_replay_endpoints(tmp_path: Path):
    client = _build_client(tmp_path)

    r_sym = client.get("/api/symbols")
    assert r_sym.status_code == 200
    symbols = [s["symbol"] for s in r_sym.json()["symbols"]]
    assert "^GSPC" in symbols and "^KS11" in symbols

    r_ov = client.get("/api/symbols/^GSPC/overview")
    assert r_ov.status_code == 200
    ov = r_ov.json()
    assert ov["min_date"] == "2024-01-02"
    assert len(ov["bars"]) == 3

    r_rep = client.get("/api/symbols/^GSPC/replay-bars", params={"start": "2024-01-03", "context_days": 1})
    assert r_rep.status_code == 200
    rep = r_rep.json()
    assert len(rep["bars"]) == 18
    assert rep["replay_start_time"] == rep["bars"][6]["time"]


def test_api_error_codes_and_upload(tmp_path: Path):
    client = _build_client(tmp_path)

    r_404 = client.get("/api/symbols/BAD_TICKER/overview")
    assert r_404.status_code == 404
    assert r_404.json()["code"] == "SYMBOL_NOT_FOUND"

    r_400 = client.get("/api/symbols/^GSPC/replay-bars", params={"start": "2024-01-04", "end": "2024-01-02"})
    assert r_400.status_code == 400
    assert r_400.json()["code"] == "INVALID_DATE_RANGE"

    bad_csv = b"date,open\n2024-01-02,100\n"
    r_422 = client.post(
        "/api/symbols/^GSPC/upload",
        files={"file": ("bad.csv", bad_csv, "text/csv")},
    )
    assert r_422.status_code == 422
    assert r_422.json()["code"] == "INVALID_FILE_SCHEMA"

    good_csv = (
        b"datetime,open,high,low,close,volume\n"
        b"2024-01-03 09:30:00,102,105,101,103,50\n"
        b"2024-01-03 10:30:00,103,106,102,104,60\n"
    )
    r_ok = client.post(
        "/api/symbols/^GSPC/upload",
        files={"file": ("good.csv", good_csv, "text/csv")},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["granularity"] == "hourly"
    assert r_ok.json()["rows_imported"] == 2
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest tests/test_api.py -v
```
Expected: FAIL with `ModuleNotFoundError: No module named 'app.main'`.

- [ ] **Step 3: Implement `backend/app/api/routes.py` and `backend/app/main.py`**

```python
# backend/app/api/routes.py
from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import JSONResponse

from app.models import OverviewResponse, ReplayBarsResponse, SymbolsResponse, UploadResponse
from app.providers.local_file import LocalFileProvider, LocalFileValidationError
from app.providers.presets import get_symbol_spec
from app.services.resolver import InvalidDateRangeError, MarketDataResolver, SymbolNotFoundError


def create_router(resolver: MarketDataResolver, local_provider: LocalFileProvider) -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/symbols", response_model=SymbolsResponse)
    def get_symbols() -> SymbolsResponse:
        return SymbolsResponse(symbols=resolver.list_symbols())

    @router.get("/symbols/{symbol}/overview", response_model=OverviewResponse)
    def get_overview(symbol: str):
        try:
            return resolver.get_overview(symbol)
        except SymbolNotFoundError as exc:
            return JSONResponse(status_code=404, content={"detail": str(exc), "code": "SYMBOL_NOT_FOUND"})

    @router.get("/symbols/{symbol}/replay-bars", response_model=ReplayBarsResponse)
    def get_replay_bars(
        symbol: str,
        start: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
        end: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        context_days: int = Query(default=60, ge=0, le=250),
        cursor: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
        limit_bars: int = Query(default=1500, ge=6, le=3000),
    ):
        try:
            return resolver.get_replay_bars(
                symbol=symbol,
                start=start,
                end=end,
                context_days=context_days,
                cursor=cursor,
                limit_bars=limit_bars,
            )
        except InvalidDateRangeError as exc:
            return JSONResponse(status_code=400, content={"detail": str(exc), "code": "INVALID_DATE_RANGE"})
        except SymbolNotFoundError as exc:
            return JSONResponse(status_code=404, content={"detail": str(exc), "code": "SYMBOL_NOT_FOUND"})

    @router.post("/symbols/{symbol}/upload", response_model=UploadResponse)
    async def upload_local_data(symbol: str, file: UploadFile = File(...)):
        content = await file.read()
        spec = get_symbol_spec(symbol)
        try:
            meta = local_provider.save_upload(
                symbol=spec.symbol,
                filename=file.filename or "upload.csv",
                content=content,
                timezone=spec.timezone,
            )
            return UploadResponse(**meta)
        except LocalFileValidationError as exc:
            return JSONResponse(status_code=422, content={"detail": str(exc), "code": "INVALID_FILE_SCHEMA"})

    return router
```

```python
# backend/app/main.py
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import create_router
from app.config import Settings
from app.providers.dukascopy import DukascopyProvider
from app.providers.local_file import LocalFileProvider
from app.providers.stooq import StooqProvider
from app.providers.yahoo import YahooProvider
from app.services.resolver import MarketDataResolver
from app.storage.cache import ParquetCacheStore


def create_app(
    resolver: MarketDataResolver | None = None,
    local_provider: LocalFileProvider | None = None,
) -> FastAPI:
    settings = Settings.default()
    local = local_provider or LocalFileProvider(settings.local_dir)
    if resolver is None:
        resolver = MarketDataResolver(
            cache=ParquetCacheStore(settings.cache_dir),
            local_provider=local,
            yahoo_provider=YahooProvider(),
            stooq_provider=StooqProvider(timeout_sec=settings.http_timeout_sec),
            dukascopy_provider=DukascopyProvider(timeout_sec=settings.http_timeout_sec),
        )

    app = FastAPI(title="What-If Invest API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(create_router(resolver, local))

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app


app = create_app()
```

- [ ] **Step 4: Run full backend test suite**

Run:
```powershell
cd backend; .venv/Scripts/python.exe -m pytest -v
```
Expected: All backend tests (22 tests) pass.

- [ ] **Step 5: Commit**

```powershell
git add -- backend/app/api backend/app/main.py backend/tests/test_api.py
git commit -m "feat(backend): expose FastAPI REST endpoints for symbols, overview, replay, and upload"
```

---

### Task 7: Frontend Scaffold, API Client & Pure TypeScript `ReplayEngine`

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`
- Create: `frontend/vite.config.ts`
- Create: `frontend/index.html`
- Create: `frontend/src/engine/types.ts`
- Create: `frontend/src/engine/replayEngine.ts`
- Create: `frontend/src/api/client.ts`
- Test: `frontend/tests/replayEngine.test.ts`

**Interfaces:**
- Consumes: Backend REST JSON contract from Task 6
- Produces:
  - `DataSourceTag`, `ReplayBar`, `ReplayStatus`, `ReplaySnapshot`, `ReplayHooks` (in `src/engine/types.ts`)
  - `ReplayEngine` class (`load`, `appendBars`, `play`, `pause`, `togglePlay`, `setSpeed`, `stepForward`, `stepBackward`, `resetToStart`, `tick(deltaMs)`, `getSnapshot()`, `getVisibleBars()`)
  - `apiClient` (`fetchSymbols`, `fetchOverview`, `fetchReplayBars`, `uploadLocalData`)

- [ ] **Step 1: Create `frontend/package.json`, `tsconfig.json`, `vite.config.ts`, `index.html` and install packages**

```json
{
  "name": "what-if-invest-frontend",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "lightweight-charts": "^5.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^4.3.4",
    "typescript": "^5.7.0",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
```

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true
  },
  "include": ["src", "tests"]
}
```

```ts
// frontend/vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
});
```

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>What-If Invest — Historical Chart Time-Machine</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Run:
```powershell
cd frontend; npm install
```
Expected: `node_modules` installed cleanly with `lightweight-charts` v5 and `vitest`.

- [ ] **Step 2: Write the failing test `frontend/tests/replayEngine.test.ts`**

```ts
import { describe, expect, it, vi } from 'vitest';
import { ReplayEngine } from '../src/engine/replayEngine';
import type { ReplayBar } from '../src/engine/types';

function makeBars(count: number, contextCount = 2): ReplayBar[] {
  const start = 1704198600;
  return Array.from({ length: count }, (_, i) => ({
    time: start + i * 3600,
    open: 100 + i,
    high: 103 + i,
    low: 98 + i,
    close: 101 + i,
    volume: 1000,
    source: 'interpolated',
    isContext: i < contextCount,
  }));
}

describe('ReplayEngine', () => {
  it('hides future bars on load and reveals only context bars initially', () => {
    const engine = new ReplayEngine();
    engine.load(makeBars(10, 3), false);
    expect(engine.getVisibleBars()).toHaveLength(3);
    expect(engine.getSnapshot().currentIndex).toBe(3);
  });

  it('advances 6 bars per 1000ms at default 6h/s speed and fires onBarClose 6 times', () => {
    const onBarClose = vi.fn();
    const onBarUpdate = vi.fn();
    const engine = new ReplayEngine({ onBarClose, onBarUpdate });
    engine.load(makeBars(20, 2), false);
    engine.play();

    // Simulate 1000ms in 20 steps of 50ms
    for (let i = 0; i < 20; i++) {
      engine.tick(50);
    }
    expect(onBarClose).toHaveBeenCalledTimes(6);
    expect(onBarUpdate).toHaveBeenCalled();
    expect(engine.getVisibleBars()).toHaveLength(8);
  });

  it('produces valid forming bar OHLC bounds during sub-bar interpolation', () => {
    const seen: ReplayBar[] = [];
    const engine = new ReplayEngine({
      onBarUpdate: (bar) => seen.push(bar),
    });
    engine.load(makeBars(10, 2), false);
    engine.setSpeed(6);
    engine.play();

    for (let i = 0; i < 10; i++) {
      engine.tick(16);
    }
    expect(seen.length).toBeGreaterThan(0);
    for (const b of seen) {
      expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close) + 1e-9);
      expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close) - 1e-9);
    }
  });

  it('fires onRangeEnd once when reaching the last bar with hasMore=false', () => {
    const onRangeEnd = vi.fn();
    const engine = new ReplayEngine({ onRangeEnd });
    engine.load(makeBars(5, 2), false);
    engine.play();
    engine.tick(2000);
    engine.tick(2000);

    expect(onRangeEnd).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().status).toBe('ended');
  });

  it('triggers onNeedMoreBars once when remaining buffer drops to <= 200 and resumes after appendBars', () => {
    const onNeedMoreBars = vi.fn();
    const engine = new ReplayEngine({ onNeedMoreBars });
    const firstBatch = makeBars(205, 2);
    engine.load(firstBatch, true);
    engine.play();

    engine.tick(1000); // advances 6 bars -> remaining <= 200
    engine.tick(100);
    expect(onNeedMoreBars).toHaveBeenCalledTimes(1);

    const lastTime = firstBatch[firstBatch.length - 1].time;
    engine.appendBars(
      [
        {
          time: lastTime + 3600,
          open: 300,
          high: 305,
          low: 299,
          close: 304,
          volume: 1000,
          source: 'dukascopy',
          isContext: false,
        },
      ],
      false
    );
    expect(engine.getSnapshot().totalLoaded).toBe(206);
  });

  it('supports stepForward, stepBackward, and resetToStart', () => {
    const engine = new ReplayEngine();
    engine.load(makeBars(10, 2), false);
    engine.stepForward();
    expect(engine.getVisibleBars()).toHaveLength(3);
    engine.stepBackward();
    expect(engine.getVisibleBars()).toHaveLength(2);
    engine.stepForward();
    engine.stepForward();
    engine.resetToStart();
    expect(engine.getVisibleBars()).toHaveLength(2);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run:
```powershell
cd frontend; npm test
```
Expected: FAIL because `../src/engine/replayEngine` does not exist.

- [ ] **Step 4: Implement `types.ts`, `replayEngine.ts`, and `api/client.ts`**

```ts
// frontend/src/engine/types.ts
export type DataSourceTag =
  | 'local'
  | 'local_interpolated'
  | 'dukascopy'
  | 'yahoo_1h'
  | 'interpolated';

export interface ReplayBar {
  time: number; // UTC Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: DataSourceTag;
  isContext: boolean;
}

export type ReplayStatus = 'idle' | 'playing' | 'paused' | 'buffering' | 'ended';

export interface ReplaySnapshot {
  status: ReplayStatus;
  speedHoursPerSec: number;
  currentIndex: number;
  replayStartIndex: number;
  totalLoaded: number;
  hasMore: boolean;
  currentBar: ReplayBar | null;
  progressRatio: number;
}

export interface ReplayHooks {
  /** Called on 60fps frames with the forming right-most candle */
  onBarUpdate?: (formingBar: ReplayBar, subProgress: number) => void;
  /** Called exactly once when a 1h bar closes (Phase 2 strategy & Phase 3 manual trade hook) */
  onBarClose?: (closedBar: ReplayBar, index: number) => void;
  /** Called once when the selected replay range completes (Phase 3 ending report trigger) */
  onRangeEnd?: (lastBar: ReplayBar) => void;
  /** Called when remaining buffered bars <= prefetch threshold and hasMore is true */
  onNeedMoreBars?: () => void;
  /** Called when playback status or step changes */
  onStateChange?: (snapshot: ReplaySnapshot) => void;
}
```

```ts
// frontend/src/engine/replayEngine.ts
import type { ReplayBar, ReplayHooks, ReplaySnapshot, ReplayStatus } from './types';

const PREFETCH_THRESHOLD = 200;
const SMOOTH_SPEED_LIMIT = 12;

function buildFormingBar(bar: ReplayBar, t: number): ReplayBar {
  const clamped = Math.max(0.01, Math.min(0.999, t));
  const bullish = bar.close >= bar.open;
  const firstExtreme = bullish ? bar.low : bar.high;
  const secondExtreme = bullish ? bar.high : bar.low;

  let price: number;
  if (clamped < 0.3) {
    const p = clamped / 0.3;
    price = bar.open + (firstExtreme - bar.open) * p;
  } else if (clamped < 0.75) {
    const p = (clamped - 0.3) / 0.45;
    price = firstExtreme + (secondExtreme - firstExtreme) * p;
  } else {
    const p = (clamped - 0.75) / 0.25;
    price = secondExtreme + (bar.close - secondExtreme) * p;
  }

  let high = Math.max(bar.open, price);
  let low = Math.min(bar.open, price);
  if (clamped >= 0.3) {
    high = Math.max(high, firstExtreme);
    low = Math.min(low, firstExtreme);
  }
  if (clamped >= 0.75) {
    high = Math.max(high, secondExtreme);
    low = Math.min(low, secondExtreme);
  }

  return {
    ...bar,
    high: Math.min(bar.high, high),
    low: Math.max(bar.low, low),
    close: price,
    volume: bar.volume * clamped,
  };
}

export class ReplayEngine {
  private bars: ReplayBar[] = [];
  private replayStartIndex = 0;
  private currentIndex = 0; // next bar index to be revealed/closed
  private subProgress = 0;
  private speedHoursPerSec = 6;
  private status: ReplayStatus = 'idle';
  private hasMore = false;
  private prefetchRequested = false;
  private hooks: ReplayHooks;

  constructor(hooks: ReplayHooks = {}) {
    this.hooks = hooks;
  }

  setHooks(hooks: ReplayHooks): void {
    this.hooks = hooks;
  }

  load(bars: ReplayBar[], hasMore: boolean): void {
    this.bars = bars.slice();
    const firstReplay = this.bars.findIndex((b) => !b.isContext);
    this.replayStartIndex = firstReplay === -1 ? this.bars.length : firstReplay;
    this.currentIndex = this.replayStartIndex;
    this.subProgress = 0;
    this.hasMore = hasMore;
    this.prefetchRequested = false;
    this.status = this.bars.length > 0 ? 'paused' : 'idle';
    this.emitState();
  }

  appendBars(newBars: ReplayBar[], hasMore: boolean): void {
    const lastTime = this.bars.length > 0 ? this.bars[this.bars.length - 1].time : -1;
    for (const b of newBars) {
      if (b.time > lastTime) {
        this.bars.push(b);
      }
    }
    this.hasMore = hasMore;
    this.prefetchRequested = false;
    if (this.status === 'buffering' && this.currentIndex < this.bars.length) {
      this.status = 'playing';
    }
    this.emitState();
  }

  play(): void {
    if (this.bars.length === 0) return;
    if (this.status === 'ended') {
      this.resetToStart();
    }
    this.status = 'playing';
    this.emitState();
  }

  pause(): void {
    if (this.status === 'playing' || this.status === 'buffering') {
      this.status = 'paused';
      this.emitState();
    }
  }

  togglePlay(): void {
    if (this.status === 'playing') {
      this.pause();
    } else {
      this.play();
    }
  }

  setSpeed(hoursPerSec: number): void {
    this.speedHoursPerSec = Math.max(0.5, Math.min(180, hoursPerSec));
    this.emitState();
  }

  resetToStart(): void {
    this.currentIndex = this.replayStartIndex;
    this.subProgress = 0;
    this.status = this.bars.length > 0 ? 'paused' : 'idle';
    this.emitState();
  }

  stepForward(): ReplayBar | null {
    if (this.currentIndex >= this.bars.length) return null;
    this.pause();
    this.subProgress = 0;
    const bar = this.bars[this.currentIndex];
    this.currentIndex += 1;
    this.hooks.onBarClose?.(bar, this.currentIndex - 1);
    this.maybeTriggerPrefetch();
    if (this.currentIndex >= this.bars.length && !this.hasMore) {
      this.status = 'ended';
      this.hooks.onRangeEnd?.(bar);
    }
    this.emitState();
    return bar;
  }

  stepBackward(): void {
    if (this.currentIndex <= this.replayStartIndex) return;
    this.pause();
    this.subProgress = 0;
    this.currentIndex -= 1;
    if (this.status === 'ended') {
      this.status = 'paused';
    }
    this.emitState();
  }

  tick(deltaMs: number): void {
    if (this.status !== 'playing' || deltaMs <= 0) return;
    if (this.currentIndex >= this.bars.length) {
      this.handleBufferEdge();
      return;
    }

    const cappedDelta = Math.min(deltaMs, 250);
    this.subProgress += (cappedDelta / 1000) * this.speedHoursPerSec;

    while (this.subProgress >= 1.0 && this.currentIndex < this.bars.length) {
      const closed = this.bars[this.currentIndex];
      this.currentIndex += 1;
      this.subProgress -= 1.0;
      this.hooks.onBarClose?.(closed, this.currentIndex - 1);
    }

    this.maybeTriggerPrefetch();

    if (this.currentIndex >= this.bars.length) {
      this.subProgress = 0;
      this.handleBufferEdge();
      return;
    }

    if (this.speedHoursPerSec <= SMOOTH_SPEED_LIMIT && this.subProgress > 0) {
      const forming = buildFormingBar(this.bars[this.currentIndex], this.subProgress);
      this.hooks.onBarUpdate?.(forming, this.subProgress);
    }
    this.emitState();
  }

  getVisibleBars(): ReplayBar[] {
    return this.bars.slice(0, this.currentIndex);
  }

  getSnapshot(): ReplaySnapshot {
    const activeIdx = Math.min(Math.max(0, this.currentIndex - 1), this.bars.length - 1);
    const replaySpan = Math.max(1, this.bars.length - this.replayStartIndex);
    const done = Math.max(0, this.currentIndex - this.replayStartIndex);
    return {
      status: this.status,
      speedHoursPerSec: this.speedHoursPerSec,
      currentIndex: this.currentIndex,
      replayStartIndex: this.replayStartIndex,
      totalLoaded: this.bars.length,
      hasMore: this.hasMore,
      currentBar: this.bars.length > 0 ? this.bars[activeIdx] : null,
      progressRatio: Math.min(1, done / replaySpan),
    };
  }

  private maybeTriggerPrefetch(): void {
    const remaining = this.bars.length - this.currentIndex;
    if (this.hasMore && !this.prefetchRequested && remaining <= PREFETCH_THRESHOLD) {
      this.prefetchRequested = true;
      this.hooks.onNeedMoreBars?.();
    }
  }

  private handleBufferEdge(): void {
    if (this.hasMore) {
      this.status = 'buffering';
      this.maybeTriggerPrefetch();
      this.emitState();
    } else if (this.status !== 'ended') {
      this.status = 'ended';
      const last = this.bars[this.bars.length - 1];
      if (last) {
        this.hooks.onRangeEnd?.(last);
      }
      this.emitState();
    }
  }

  private emitState(): void {
    this.hooks.onStateChange?.(this.getSnapshot());
  }
}
```

```ts
// frontend/src/api/client.ts
import type { DataSourceTag, ReplayBar } from '../engine/types';

export interface SymbolInfo {
  symbol: string;
  name: string;
  market: 'US' | 'KR';
  timezone: string;
  is_preset: boolean;
  has_local_data: boolean;
  min_date: string | null;
  max_date: string | null;
}

export interface DailyBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CoverageSegment {
  from_date: string;
  to_date: string;
  source: DataSourceTag;
}

export interface OverviewResponse {
  symbol: string;
  name: string;
  market: 'US' | 'KR';
  timezone: string;
  min_date: string;
  max_date: string;
  bars: DailyBar[];
  coverage: CoverageSegment[];
  notice: string | null;
}

export interface ReplayBarsResponse {
  symbol: string;
  timezone: string;
  replay_start_time: number | null;
  bars: ReplayBar[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface UploadResponse {
  symbol: string;
  granularity: 'hourly' | 'daily';
  rows_imported: number;
  from_date: string;
  to_date: string;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(
      data.detail || `요청 실패 (${res.status})`,
      data.code || 'UNKNOWN_ERROR',
      res.status
    );
  }
  return data as T;
}

export const apiClient = {
  async fetchSymbols(): Promise<SymbolInfo[]> {
    const res = await fetch('/api/symbols');
    const body = await parseResponse<{ symbols: SymbolInfo[] }>(res);
    return body.symbols;
  },

  async fetchOverview(symbol: string): Promise<OverviewResponse> {
    const res = await fetch(`/api/symbols/${encodeURIComponent(symbol)}/overview`);
    return parseResponse<OverviewResponse>(res);
  },

  async fetchReplayBars(params: {
    symbol: string;
    start: string;
    end?: string;
    contextDays?: number;
    cursor?: string;
    limitBars?: number;
  }): Promise<ReplayBarsResponse> {
    const query = new URLSearchParams({ start: params.start });
    if (params.end) query.set('end', params.end);
    if (params.contextDays !== undefined) query.set('context_days', String(params.contextDays));
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limitBars !== undefined) query.set('limit_bars', String(params.limitBars));

    const res = await fetch(
      `/api/symbols/${encodeURIComponent(params.symbol)}/replay-bars?${query.toString()}`
    );
    const raw = await parseResponse<{
      symbol: string;
      timezone: string;
      replay_start_time: number | null;
      bars: Array<{
        time: number;
        open: number;
        high: number;
        low: number;
        close: number;
        volume: number;
        source: DataSourceTag;
        is_context: boolean;
      }>;
      next_cursor: string | null;
      has_more: boolean;
    }>(res);

    return {
      symbol: raw.symbol,
      timezone: raw.timezone,
      replay_start_time: raw.replay_start_time,
      bars: raw.bars.map((b) => ({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        source: b.source,
        isContext: b.is_context,
      })),
      next_cursor: raw.next_cursor,
      has_more: raw.has_more,
    };
  },

  async uploadLocalData(symbol: string, file: File): Promise<UploadResponse> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/symbols/${encodeURIComponent(symbol)}/upload`, {
      method: 'POST',
      body: form,
    });
    return parseResponse<UploadResponse>(res);
  },
};
```

- [ ] **Step 5: Run Vitest to verify pass**

Run:
```powershell
cd frontend; npm test; npm run typecheck
```
Expected: 6 tests passed, zero TypeScript errors.

- [ ] **Step 6: Commit**

```powershell
git add -- frontend/package.json frontend/package-lock.json frontend/tsconfig.json frontend/vite.config.ts frontend/index.html frontend/src/engine frontend/src/api frontend/tests
git commit -m "feat(frontend): scaffold Vite React app, API client, and ReplayEngine"
```

---

### Task 8: Trading Terminal UI Components (Dark Layout, ~80% Main Chart)

**Files:**
- Create: `frontend/src/styles/terminal.css`
- Create: `frontend/src/components/TopBar.tsx`
- Create: `frontend/src/components/MainReplayChart.tsx`
- Create: `frontend/src/components/PlaybackBar.tsx`
- Create: `frontend/src/components/OverviewMinimap.tsx`
- Create: `frontend/src/components/UploadModal.tsx`
- Create: `frontend/src/App.tsx`
- Create: `frontend/src/main.tsx`

**Interfaces:**
- Consumes: `apiClient` (`src/api/client.ts`), `ReplayEngine` & types (`src/engine/replayEngine.ts`, `src/engine/types.ts`), `lightweight-charts` v5 (`createChart`, `CandlestickSeries`, `LineSeries`, `AreaSeries`, `UTCTimestamp`)
- Produces: Complete runnable Trading Terminal SPA

- [ ] **Step 1: Create `frontend/src/styles/terminal.css`**

```css
:root {
  --bg-root: #0b0e14;
  --bg-panel: #131722;
  --bg-elevated: #1c2230;
  --border: #242c3d;
  --text-primary: #e6edf7;
  --text-muted: #8b95a7;
  --accent: #3b82f6;
  --up: #26a69a;
  --down: #ef5350;
  --warn: #f59e0b;
}

* {
  box-sizing: border-box;
}

html, body, #root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-root);
  color: var(--text-primary);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans KR', sans-serif;
  font-size: 13px;
}

.terminal-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
}

.topbar {
  height: 46px;
  flex-shrink: 0;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  gap: 12px;
}

.topbar-left, .topbar-center, .topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.symbol-btn {
  background: transparent;
  color: var(--text-muted);
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 5px 10px;
  cursor: pointer;
  font-weight: 600;
}

.symbol-btn:hover {
  color: var(--text-primary);
  background: var(--bg-elevated);
}

.symbol-btn.active {
  color: #fff;
  background: var(--accent);
}

.ticker-form {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ticker-input, .date-input {
  background: var(--bg-root);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 4px 8px;
  font-size: 12px;
}

.ticker-input {
  width: 110px;
  text-transform: uppercase;
}

.btn {
  background: var(--bg-elevated);
  color: var(--text-primary);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 4px 10px;
  cursor: pointer;
  font-size: 12px;
}

.btn:hover {
  border-color: var(--accent);
}

.btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
  font-weight: 600;
}

.btn.active {
  background: rgba(59, 130, 246, 0.25);
  border-color: var(--accent);
  color: #93c5fd;
}

.clock-display {
  font-variant-numeric: tabular-nums;
  font-family: 'JetBrains Mono', 'Consolas', monospace;
  font-weight: 600;
  font-size: 14px;
  color: var(--text-primary);
}

.price-display {
  font-variant-numeric: tabular-nums;
  font-family: 'JetBrains Mono', 'Consolas', monospace;
  font-weight: 700;
  font-size: 15px;
}

.price-display.up { color: var(--up); }
.price-display.down { color: var(--down); }

.source-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text-muted);
}

.source-badge.real { border-color: var(--up); color: var(--up); }
.source-badge.local { border-color: var(--accent); color: #93c5fd; }
.source-badge.interp { border-color: var(--warn); color: var(--warn); }

.main-chart-stage {
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  background: var(--bg-root);
}

.chart-canvas {
  width: 100%;
  height: 100%;
}

.chart-overlay-pill {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 10;
  background: rgba(19, 23, 34, 0.82);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 10px;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
}

.return-live-btn {
  position: absolute;
  right: 72px;
  bottom: 36px;
  z-index: 15;
}

.playback-bar {
  height: 46px;
  flex-shrink: 0;
  background: var(--bg-panel);
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  gap: 10px;
}

.playback-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.minimap-section {
  flex-shrink: 0;
  height: 116px;
  background: var(--bg-panel);
  display: flex;
  flex-direction: column;
  position: relative;
}

.minimap-section.collapsed {
  height: 28px;
}

.minimap-header {
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-muted);
}

.minimap-canvas-wrap {
  flex: 1;
  position: relative;
  min-height: 0;
}

.spoiler-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  background: rgba(11, 14, 20, 0.85);
  backdrop-filter: blur(4px);
  pointer-events: none;
  border-left: 2px dashed var(--accent);
}

.toast-banner {
  position: absolute;
  top: 54px;
  right: 16px;
  z-index: 30;
  background: #1f2937;
  border: 1px solid var(--warn);
  color: var(--text-primary);
  padding: 8px 12px;
  border-radius: 6px;
  max-width: 420px;
}

.toast-banner.error {
  border-color: var(--down);
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}

.modal-card {
  width: 420px;
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
```

- [ ] **Step 2: Create `TopBar.tsx`, `MainReplayChart.tsx`, `PlaybackBar.tsx`, `OverviewMinimap.tsx`, `UploadModal.tsx`**

```tsx
// frontend/src/components/TopBar.tsx
import React, { useState } from 'react';
import type { SymbolInfo } from '../api/client';
import type { DataSourceTag, ReplayBar } from '../engine/types';

interface TopBarProps {
  symbols: SymbolInfo[];
  activeSymbol: string;
  timezone: string;
  currentBar: ReplayBar | null;
  referenceClose: number | null;
  chartMode: 'candlestick' | 'line';
  onSelectSymbol: (symbol: string) => void;
  onChangeChartMode: (mode: 'candlestick' | 'line') => void;
  onOpenUpload: () => void;
}

function formatClock(epochSec: number, timezone: string): string {
  const dt = new Date(epochSec * 1000);
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
  const tzLabel = timezone === 'Asia/Seoul' ? 'KST' : 'ET';
  return `${parts} ${tzLabel}`;
}

function sourceLabel(source: DataSourceTag): { text: string; cls: string } {
  switch (source) {
    case 'local':
      return { text: '로컬 1h', cls: 'local' };
    case 'local_interpolated':
      return { text: '로컬 일봉 보간', cls: 'local' };
    case 'dukascopy':
      return { text: '실제 1h · Dukascopy', cls: 'real' };
    case 'yahoo_1h':
      return { text: '실제 1h · Yahoo', cls: 'real' };
    default:
      return { text: '일봉 보간 (OHLC)', cls: 'interp' };
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  symbols,
  activeSymbol,
  timezone,
  currentBar,
  referenceClose,
  chartMode,
  onSelectSymbol,
  onChangeChartMode,
  onOpenUpload,
}) => {
  const [tickerInput, setTickerInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tickerInput.trim().toUpperCase();
    if (!cleaned) return;
    onSelectSymbol(cleaned);
    setTickerInput('');
  };

  const price = currentBar?.close ?? null;
  const pct =
    price !== null && referenceClose && referenceClose > 0
      ? ((price - referenceClose) / referenceClose) * 100
      : null;
  const badge = currentBar ? sourceLabel(currentBar.source) : null;

  return (
    <header className="topbar">
      <div className="topbar-left">
        {symbols.slice(0, 6).map((s) => (
          <button
            key={s.symbol}
            type="button"
            className={`symbol-btn ${s.symbol === activeSymbol ? 'active' : ''}`}
            onClick={() => onSelectSymbol(s.symbol)}
          >
            {s.name}
          </button>
        ))}
        <form className="ticker-form" onSubmit={handleSubmit}>
          <input
            className="ticker-input"
            placeholder="티커 (AAPL, 005930.KS)"
            value={tickerInput}
            onChange={(e) => setTickerInput(e.target.value)}
          />
          <button type="submit" className="btn">이동</button>
        </form>
      </div>

      <div className="topbar-center">
        {currentBar ? (
          <>
            <span className="clock-display">{formatClock(currentBar.time, timezone)}</span>
            <span className={`price-display ${pct !== null && pct < 0 ? 'down' : 'up'}`}>
              {price?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {pct !== null && ` (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`}
            </span>
          </>
        ) : (
          <span className="clock-display">차트 로딩 중...</span>
        )}
      </div>

      <div className="topbar-right">
        {badge && <span className={`source-badge ${badge.cls}`}>{badge.text}</span>}
        <button
          type="button"
          className={`btn ${chartMode === 'candlestick' ? 'active' : ''}`}
          onClick={() => onChangeChartMode(chartMode === 'candlestick' ? 'line' : 'candlestick')}
        >
          {chartMode === 'candlestick' ? '캔들' : '라인'}
        </button>
        <button type="button" className="btn" onClick={onOpenUpload}>
          CSV/Parquet
        </button>
      </div>
    </header>
  );
};
```

```tsx
// frontend/src/components/MainReplayChart.tsx
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { ReplayBar } from '../engine/types';

export interface MainReplayChartHandle {
  setBars: (bars: ReplayBar[]) => void;
  updateBar: (bar: ReplayBar) => void;
}

interface MainReplayChartProps {
  symbolName: string;
  chartMode: 'candlestick' | 'line';
  loading: boolean;
}

export const MainReplayChart = React.forwardRef<MainReplayChartHandle, MainReplayChartProps>(
  ({ symbolName, chartMode, loading }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ISeriesApi<'Candlestick'> | ISeriesApi<'Line'> | null>(null);
    const barsRef = useRef<ReplayBar[]>([]);
    const chartModeRef = useRef<'candlestick' | 'line'>(chartMode);
    chartModeRef.current = chartMode;
    const autoFollowRef = useRef(true);
    const [autoFollow, setAutoFollow] = useState(true);

    const toSeriesPoint = (bar: ReplayBar) =>
      chartModeRef.current === 'candlestick'
        ? {
            time: bar.time as UTCTimestamp,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
          }
        : {
            time: bar.time as UTCTimestamp,
            value: bar.close,
          };

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const chart = createChart(el, {
        layout: {
          background: { type: ColorType.Solid, color: '#0b0e14' },
          textColor: '#9aa4b6',
        },
        grid: {
          vertLines: { color: '#171c28' },
          horzLines: { color: '#171c28' },
        },
        crosshair: { mode: 0 },
        rightPriceScale: { borderColor: '#242c3d' },
        timeScale: {
          borderColor: '#242c3d',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 8,
        },
      });
      chartRef.current = chart;

      const onLogicalRange = () => {
        const scrollPos = chart.timeScale().scrollPosition();
        if (scrollPos < -3 && autoFollowRef.current) {
          autoFollowRef.current = false;
          setAutoFollow(false);
        }
      };
      chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRange);

      const resizeObs = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect && rect.width > 0 && rect.height > 0) {
          chart.applyOptions({ width: rect.width, height: rect.height });
        }
      });
      resizeObs.observe(el);

      return () => {
        resizeObs.disconnect();
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onLogicalRange);
        chart.remove();
        chartRef.current = null;
        seriesRef.current = null;
      };
    }, []);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (seriesRef.current) {
        chart.removeSeries(seriesRef.current);
      }
      const nextSeries =
        chartMode === 'candlestick'
          ? chart.addSeries(CandlestickSeries, {
              upColor: '#26a69a',
              downColor: '#ef5350',
              borderVisible: false,
              wickUpColor: '#26a69a',
              wickDownColor: '#ef5350',
            })
          : chart.addSeries(LineSeries, {
              color: '#3b82f6',
              lineWidth: 2,
            });
      seriesRef.current = nextSeries;
      if (barsRef.current.length > 0) {
        nextSeries.setData(barsRef.current.map(toSeriesPoint) as never);
      }
    }, [chartMode]);

    useImperativeHandle(ref, () => ({
      setBars(bars: ReplayBar[]) {
        barsRef.current = bars.slice();
        if (!seriesRef.current || !chartRef.current) return;
        seriesRef.current.setData(bars.map(toSeriesPoint) as never);
        if (autoFollowRef.current) {
          chartRef.current.timeScale().scrollToRealTime();
        }
      },
      updateBar(bar: ReplayBar) {
        if (!seriesRef.current || !chartRef.current) return;
        const arr = barsRef.current;
        if (arr.length > 0 && arr[arr.length - 1].time === bar.time) {
          arr[arr.length - 1] = bar;
        } else {
          arr.push(bar);
        }
        seriesRef.current.update(toSeriesPoint(bar) as never);
        if (autoFollowRef.current) {
          chartRef.current.timeScale().scrollToRealTime();
        }
      },
    }));

    const handleReturnLive = () => {
      autoFollowRef.current = true;
      setAutoFollow(true);
      chartRef.current?.timeScale().scrollToRealTime();
    };

    return (
      <section className="main-chart-stage">
        <div className="chart-overlay-pill">
          <strong>{symbolName}</strong> · 1H 리플레이 (미래 숨김)
          {loading ? ' · 불러오는 중...' : ''}
        </div>
        <div ref={containerRef} className="chart-canvas" />
        {!autoFollow && (
          <button type="button" className="btn primary return-live-btn" onClick={handleReturnLive}>
            현재 시점으로 복귀 →
          </button>
        )}
      </section>
    );
  }
);
```

```tsx
// frontend/src/components/PlaybackBar.tsx
import React from 'react';
import type { ReplayStatus } from '../engine/types';

interface PlaybackBarProps {
  status: ReplayStatus;
  speedHoursPerSec: number;
  startDate: string;
  endDate: string;
  minDate: string;
  maxDate: string;
  autoPlayOnClick: boolean;
  onTogglePlay: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onReset: () => void;
  onChangeSpeed: (speed: number) => void;
  onApplyRange: (start: string, end: string) => void;
  onToggleAutoPlay: () => void;
}

const SPEED_PRESETS = [
  { label: '1h/s', value: 1 },
  { label: '3h/s', value: 3 },
  { label: '6h/s ★', value: 6 },
  { label: '12h/s', value: 12 },
  { label: '1주/s', value: 30 },
  { label: '1달/s', value: 120 },
];

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  status,
  speedHoursPerSec,
  startDate,
  endDate,
  minDate,
  maxDate,
  autoPlayOnClick,
  onTogglePlay,
  onStepBack,
  onStepForward,
  onReset,
  onChangeSpeed,
  onApplyRange,
  onToggleAutoPlay,
}) => {
  return (
    <div className="playback-bar">
      <div className="playback-group">
        <button type="button" className="btn primary" onClick={onTogglePlay}>
          {status === 'playing' ? '⏸ 일시정지' : status === 'buffering' ? '⏳ 로딩' : '▶ 재생'}
        </button>
        <button type="button" className="btn" onClick={onStepBack} title="1봉 뒤로 (←)">
          ◀
        </button>
        <button type="button" className="btn" onClick={onStepForward} title="1봉 앞으로 (→)">
          ▶
        </button>
        <button type="button" className="btn" onClick={onReset} title="시작 시점으로">
          ↺
        </button>
      </div>

      <div className="playback-group">
        {SPEED_PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            className={`btn ${Math.abs(speedHoursPerSec - p.value) < 0.01 ? 'active' : ''}`}
            onClick={() => onChangeSpeed(p.value)}
          >
            {p.label}
          </button>
        ))}
        <input
          type="range"
          min={1}
          max={180}
          step={1}
          value={speedHoursPerSec}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
          style={{ width: 84 }}
        />
      </div>

      <div className="playback-group">
        <label>
          시작
          <input
            type="date"
            className="date-input"
            value={startDate}
            min={minDate}
            max={endDate || maxDate}
            onChange={(e) => onApplyRange(e.target.value, endDate)}
          />
        </label>
        <span>~</span>
        <label>
          종료
          <input
            type="date"
            className="date-input"
            value={endDate}
            min={startDate || minDate}
            max={maxDate}
            onChange={(e) => onApplyRange(startDate, e.target.value)}
          />
        </label>
        <button
          type="button"
          className={`btn ${autoPlayOnClick ? 'active' : ''}`}
          onClick={onToggleAutoPlay}
          title="전체 차트에서 날짜 클릭 시 즉시 재생"
        >
          클릭 즉시재생
        </button>
      </div>
    </div>
  );
};
```

```tsx
// frontend/src/components/OverviewMinimap.tsx
import React, { useEffect, useRef, useState } from 'react';
import { AreaSeries, ColorType, createChart, type IChartApi, type ISeriesApi } from 'lightweight-charts';
import type { DailyBar } from '../api/client';

interface OverviewMinimapProps {
  bars: DailyBar[];
  minDate: string;
  maxDate: string;
  currentDateStr: string | null;
  onSelectDate: (dateStr: string) => void;
}

export const OverviewMinimap: React.FC<OverviewMinimapProps> = ({
  bars,
  minDate,
  maxDate,
  currentDateStr,
  onSelectDate,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const onSelectRef = useRef(onSelectDate);
  onSelectRef.current = onSelectDate;

  const [collapsed, setCollapsed] = useState(false);
  const [spoilerHide, setSpoilerHide] = useState(false);

  useEffect(() => {
    if (collapsed) return;
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#131722' },
        textColor: '#8b95a7',
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: '#1b2231' },
      },
      rightPriceScale: { visible: false },
      timeScale: { borderColor: '#242c3d' },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: '#3b82f6',
      topColor: 'rgba(59, 130, 246, 0.35)',
      bottomColor: 'rgba(59, 130, 246, 0.02)',
      lineWidth: 1,
    });
    chartRef.current = chart;
    seriesRef.current = series;

    if (bars.length > 0) {
      series.setData(bars.map((b) => ({ time: b.time, value: b.close })));
      chart.timeScale().fitContent();
    }

    const handleClick = (param: { time?: unknown }) => {
      if (typeof param.time === 'string') {
        onSelectRef.current(param.time);
      } else if (
        param.time &&
        typeof param.time === 'object' &&
        'year' in param.time &&
        'month' in param.time &&
        'day' in param.time
      ) {
        const bd = param.time as { year: number; month: number; day: number };
        const formatted = `${bd.year}-${String(bd.month).padStart(2, '0')}-${String(bd.day).padStart(2, '0')}`;
        onSelectRef.current(formatted);
      }
    };
    chart.subscribeClick(handleClick);

    const resizeObs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
        chart.timeScale().fitContent();
      }
    });
    resizeObs.observe(el);

    return () => {
      resizeObs.disconnect();
      chart.unsubscribeClick(handleClick);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [collapsed]);

  useEffect(() => {
    if (!seriesRef.current || !chartRef.current || bars.length === 0) return;
    seriesRef.current.setData(bars.map((b) => ({ time: b.time, value: b.close })));
    chartRef.current.timeScale().fitContent();
  }, [bars]);

  // Compute spoiler mask width from currentDateStr position in bars
  let maskWidthPct = 0;
  if (spoilerHide && currentDateStr && bars.length > 1) {
    const idx = bars.findIndex((b) => b.time >= currentDateStr);
    if (idx >= 0) {
      maskWidthPct = Math.max(0, Math.min(100, ((bars.length - 1 - idx) / (bars.length - 1)) * 100));
    }
  }

  return (
    <section className={`minimap-section ${collapsed ? 'collapsed' : ''}`}>
      <div className="minimap-header">
        <span>
          전체 역사 타임라인 ({minDate || '—'} ~ {maxDate || '—'}) · 원하는 날짜를 클릭하면 그 시점으로 이동합니다
        </span>
        <div className="playback-group">
          <button
            type="button"
            className={`btn ${spoilerHide ? 'active' : ''}`}
            onClick={() => setSpoilerHide((v) => !v)}
          >
            스포일러 방지
          </button>
          <button type="button" className="btn" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? '타임라인 펼치기 ▲' : '접기 ▼'}
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="minimap-canvas-wrap">
          <div ref={containerRef} className="chart-canvas" />
          {spoilerHide && maskWidthPct > 0 && (
            <div className="spoiler-mask" style={{ width: `${maskWidthPct}%` }} />
          )}
        </div>
      )}
    </section>
  );
};
```

```tsx
// frontend/src/components/UploadModal.tsx
import React, { useState } from 'react';
import { apiClient, ApiClientError } from '../api/client';

interface UploadModalProps {
  symbol: string;
  onClose: () => void;
  onUploaded: (message: string) => void;
}

export const UploadModal: React.FC<UploadModalProps> = ({ symbol, onClose, onUploaded }) => {
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.uploadLocalData(symbol, file);
      onUploaded(
        `${res.symbol} 로컬 ${res.granularity === 'hourly' ? '시간봉' : '일봉'} ${res.rows_imported.toLocaleString()}행 반영 (${res.from_date} ~ ${res.to_date})`
      );
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : '업로드에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <h3 style={{ margin: 0 }}>로컬 CSV / Parquet 업로드 ({symbol})</h3>
        <p style={{ margin: 0, color: 'var(--text-muted)', lineHeight: 1.5 }}>
          필수 컬럼: <code>date/datetime</code>, <code>open</code>, <code>high</code>,{' '}
          <code>low</code>, <code>close</code> (선택: <code>volume</code>). 업로드된 구간의 데이터는
          외부 API보다 최우선으로 적용됩니다.
        </p>
        <input
          type="file"
          accept=".csv,.parquet"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        {error && <div style={{ color: 'var(--down)' }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={!file || submitting}>
            {submitting ? '업로드 중...' : '업로드'}
          </button>
        </div>
      </form>
    </div>
  );
};
```

- [ ] **Step 3: Create `frontend/src/App.tsx` and `frontend/src/main.tsx`**

```tsx
// frontend/src/App.tsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiClient,
  ApiClientError,
  type OverviewResponse,
  type SymbolInfo,
} from './api/client';
import { MainReplayChart, type MainReplayChartHandle } from './components/MainReplayChart';
import { OverviewMinimap } from './components/OverviewMinimap';
import { PlaybackBar } from './components/PlaybackBar';
import { TopBar } from './components/TopBar';
import { UploadModal } from './components/UploadModal';
import { ReplayEngine } from './engine/replayEngine';
import type { ReplayBar, ReplaySnapshot } from './engine/types';

function epochToDateStr(epochSec: number, timezone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(epochSec * 1000));
}

export const App: React.FC = () => {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [activeSymbol, setActiveSymbol] = useState<string>('^GSPC');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [chartMode, setChartMode] = useState<'candlestick' | 'line'>('candlestick');
  const [autoPlayOnClick, setAutoPlayOnClick] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [uploadOpen, setUploadOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [snapshot, setSnapshot] = useState<ReplaySnapshot>({
    status: 'idle',
    speedHoursPerSec: 6,
    currentIndex: 0,
    replayStartIndex: 0,
    totalLoaded: 0,
    hasMore: false,
    currentBar: null,
    progressRatio: 0,
  });

  const chartRef = useRef<MainReplayChartHandle | null>(null);
  const engineRef = useRef<ReplayEngine>(new ReplayEngine());
  const nextCursorRef = useRef<string | null>(null);
  const rangeRef = useRef({ symbol: '^GSPC', start: '', end: '' });
  const refCloseRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const loadReplayRange = useCallback(
    async (symbol: string, start: string, end: string, autoStart: boolean) => {
      setLoading(true);
      rangeRef.current = { symbol, start, end };
      try {
        const res = await apiClient.fetchReplayBars({
          symbol,
          start,
          end,
          contextDays: 60,
          limitBars: 1500,
        });
        nextCursorRef.current = res.next_cursor;
        engineRef.current.load(res.bars, res.has_more);
        const visible = engineRef.current.getVisibleBars();
        refCloseRef.current = visible.length > 0 ? visible[visible.length - 1].close : null;
        chartRef.current?.setBars(visible);
        if (autoStart) {
          engineRef.current.play();
        }
      } catch (err) {
        showToast(err instanceof ApiClientError ? err.message : '리플레이 데이터를 불러오지 못했습니다.', true);
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  const loadSymbol = useCallback(
    async (symbol: string) => {
      setLoading(true);
      setActiveSymbol(symbol);
      engineRef.current.pause();
      try {
        const ov = await apiClient.fetchOverview(symbol);
        setOverview(ov);
        if (ov.notice) showToast(ov.notice);
        // Default initial position: ~2008-09-01 if available, else 80% through history
        const defaultStart =
          ov.min_date <= '2008-09-01' && ov.max_date >= '2008-09-01'
            ? '2008-09-01'
            : ov.bars[Math.max(0, Math.floor(ov.bars.length * 0.7))]?.time || ov.min_date;
        setStartDate(defaultStart);
        setEndDate(ov.max_date);
        await loadReplayRange(symbol, defaultStart, ov.max_date, false);
      } catch (err) {
        showToast(err instanceof ApiClientError ? err.message : '심볼을 불러오지 못했습니다.', true);
      } finally {
        setLoading(false);
      }
    },
    [loadReplayRange, showToast]
  );

  useEffect(() => {
    const engine = engineRef.current;
    engine.setHooks({
      onBarUpdate: (formingBar: ReplayBar) => {
        chartRef.current?.updateBar(formingBar);
      },
      onBarClose: (closedBar: ReplayBar) => {
        chartRef.current?.updateBar(closedBar);
      },
      onRangeEnd: () => {
        showToast('선택한 구간의 리플레이가 종료되었습니다.');
      },
      onNeedMoreBars: async () => {
        const cursor = nextCursorRef.current;
        if (!cursor) return;
        const { symbol, start, end } = rangeRef.current;
        try {
          const next = await apiClient.fetchReplayBars({
            symbol,
            start,
            end,
            cursor,
            limitBars: 1500,
          });
          nextCursorRef.current = next.next_cursor;
          engine.appendBars(next.bars, next.has_more);
        } catch {
          showToast('다음 구간 데이터를 불러오지 못했습니다.', true);
        }
      },
      onStateChange: (snap) => setSnapshot(snap),
    });
  }, [showToast]);

  // 60fps animation loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const frame = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      engineRef.current.tick(dt);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Keyboard shortcuts: Space (play/pause), Left/Right (step)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        engineRef.current.togglePlay();
      } else if (e.code === 'ArrowRight') {
        engineRef.current.stepForward();
      } else if (e.code === 'ArrowLeft') {
        engineRef.current.stepBackward();
        chartRef.current?.setBars(engineRef.current.getVisibleBars());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    apiClient.fetchSymbols().then(setSymbols).catch(() => {});
    loadSymbol('^GSPC');
  }, [loadSymbol]);

  const handleSelectDateOnMinimap = (clickedDate: string) => {
    if (!overview) return;
    const nextEnd = clickedDate > endDate ? overview.max_date : endDate;
    setStartDate(clickedDate);
    setEndDate(nextEnd);
    loadReplayRange(activeSymbol, clickedDate, nextEnd, autoPlayOnClick);
  };

  const handleApplyRange = (nextStart: string, nextEnd: string) => {
    if (!nextStart || !nextEnd || nextStart > nextEnd) return;
    setStartDate(nextStart);
    setEndDate(nextEnd);
    loadReplayRange(activeSymbol, nextStart, nextEnd, false);
  };

  const currentDateStr =
    snapshot.currentBar && overview
      ? epochToDateStr(snapshot.currentBar.time, overview.timezone)
      : startDate || null;

  return (
    <div className="terminal-shell">
      <TopBar
        symbols={symbols}
        activeSymbol={activeSymbol}
        timezone={overview?.timezone ?? 'America/New_York'}
        currentBar={snapshot.currentBar}
        referenceClose={refCloseRef.current}
        chartMode={chartMode}
        onSelectSymbol={loadSymbol}
        onChangeChartMode={setChartMode}
        onOpenUpload={() => setUploadOpen(true)}
      />

      <MainReplayChart
        ref={chartRef}
        symbolName={overview?.name ?? activeSymbol}
        chartMode={chartMode}
        loading={loading}
      />

      <PlaybackBar
        status={snapshot.status}
        speedHoursPerSec={snapshot.speedHoursPerSec}
        startDate={startDate}
        endDate={endDate}
        minDate={overview?.min_date ?? ''}
        maxDate={overview?.max_date ?? ''}
        autoPlayOnClick={autoPlayOnClick}
        onTogglePlay={() => engineRef.current.togglePlay()}
        onStepBack={() => {
          engineRef.current.stepBackward();
          chartRef.current?.setBars(engineRef.current.getVisibleBars());
        }}
        onStepForward={() => engineRef.current.stepForward()}
        onReset={() => {
          engineRef.current.resetToStart();
          chartRef.current?.setBars(engineRef.current.getVisibleBars());
        }}
        onChangeSpeed={(s) => engineRef.current.setSpeed(s)}
        onApplyRange={handleApplyRange}
        onToggleAutoPlay={() => setAutoPlayOnClick((v) => !v)}
      />

      <OverviewMinimap
        bars={overview?.bars ?? []}
        minDate={overview?.min_date ?? ''}
        maxDate={overview?.max_date ?? ''}
        currentDateStr={currentDateStr}
        onSelectDate={handleSelectDateOnMinimap}
      />

      {toast && <div className={`toast-banner ${toast.isError ? 'error' : ''}`}>{toast.text}</div>}

      {uploadOpen && (
        <UploadModal
          symbol={activeSymbol}
          onClose={() => setUploadOpen(false)}
          onUploaded={(msg) => {
            showToast(msg);
            apiClient.fetchSymbols().then(setSymbols).catch(() => {});
            loadSymbol(activeSymbol);
          }}
        />
      )}
    </div>
  );
};
```

```tsx
// frontend/src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles/terminal.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

- [ ] **Step 4: Run typecheck, unit tests, and production build**

Run:
```powershell
cd frontend; npm run typecheck; npm test; npm run build
```
Expected: Zero TypeScript errors, 6 Vitest tests passed, Vite build succeeds.

- [ ] **Step 5: Commit**

```powershell
git add -- frontend/src
git commit -m "feat(frontend): build dark trading terminal UI with Lightweight Charts v5"
```

---

### Task 9: Launch Script (`scripts/dev.ps1`), README & Full End-to-End Verification

**Files:**
- Create: `scripts/dev.ps1`
- Create: `README.md`

**Interfaces:**
- Consumes: `backend/app/main.py`, `frontend/package.json`
- Produces: One-command local launcher + verified live full-stack application

- [ ] **Step 1: Create `scripts/dev.ps1` and `README.md`**

```powershell
# scripts/dev.ps1
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root "backend"
$FrontendDir = Join-Path $Root "frontend"
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
    Push-Location $BackendDir
    uv venv .venv
    uv pip install --python $PythonExe -e ".[dev]"
    Pop-Location
}

if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    Write-Host "Installing frontend packages..." -ForegroundColor Cyan
    Push-Location $FrontendDir
    npm install
    Pop-Location
}

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
$BackendJob = Start-Process -FilePath $PythonExe `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000", "--reload" `
    -WorkingDirectory $BackendDir -PassThru

Write-Host "Starting Vite frontend on http://localhost:5173 ..." -ForegroundColor Green
try {
    Push-Location $FrontendDir
    npm run dev
} finally {
    Pop-Location
    if ($BackendJob -and -not $BackendJob.HasExited) {
        Stop-Process -Id $BackendJob.Id -Force
    }
}
```

```markdown
# What-If Invest

과거 금융 차트를 영상처럼 되감아 보며 포트폴리오와 분할매수 전략을 실험하는 로컬 웹 시뮬레이터입니다.

## Phase 1 기능 (차트 타임머신 코어)
- 초장기 전체 차트 조회: S&P 500 (`^GSPC`, 1927~), NASDAQ 종합 (`^IXIC`, 1971~), NASDAQ 100 (`^NDX`, 1985~), KOSPI (`^KS11`, 1980~) + 임의 미국/한국 티커(`AAPL`, `005930.KS` 등)
- 3계층 데이터 우선순위: 로컬 CSV/Parquet 업로드 > 무료 실제 1시간봉(Dukascopy 2011~, Yahoo 최근 2년) > 초장기 일봉 OHLC 결정론적 보간
- 트레이딩 터미널 UI: 메인 차트 80% 풀뷰, 미래 숨김, 야간/주말 휴장 스킵, 기본 `1초 = 6장중시간` 60fps 리플레이, 전체 역사 미니맵 클릭 점프

## 실행 방법
```powershell
.\scripts\dev.ps1
```
브라우저에서 `http://localhost:5173`을 엽니다.

## 테스트 실행
```powershell
cd backend; .venv\Scripts\python.exe -m pytest -v
cd frontend; npm test; npm run build
```
```

- [ ] **Step 2: Run full automated test suites (backend + frontend)**

Run:
```powershell
cd C:\Users\cmksc\orca\projects\what-if-invest\backend; .venv\Scripts\python.exe -m pytest -v
cd C:\Users\cmksc\orca\projects\what-if-invest\frontend; npm run typecheck; npm test; npm run build
```
Expected: All backend pytest tests pass, all frontend Vitest tests pass, production build succeeds.

- [ ] **Step 3: Live smoke test against running backend server**

Start FastAPI transiently and verify live `/health`, `/api/symbols`, `/api/symbols/^GSPC/overview` (1927~), `/api/symbols/^KS11/overview` (1980~), and `/api/symbols/^GSPC/replay-bars?start=2008-09-15&end=2008-10-15` return `200 OK` with expected date spans and bar counts.

- [ ] **Step 4: Commit**

```powershell
git add -- scripts/dev.ps1 README.md
git commit -m "chore: add dev launcher script and Phase 1 README"
```
