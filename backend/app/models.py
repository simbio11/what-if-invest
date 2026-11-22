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
