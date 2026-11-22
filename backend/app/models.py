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


# ==================== Phase 2: Portfolio & Strategy Simulator ====================

StrategyType = Literal["dca", "lump_sum", "dip_buy", "ma_weighted"]
FrequencyType = Literal["daily", "weekly", "monthly"]
RebalanceFreqType = Literal["none", "monthly", "quarterly", "yearly"]
CurrencyType = Literal["KRW", "USD"]
EndingGrade = Literal["S", "A", "B", "C", "D"]


class AllocationItem(BaseModel):
    symbol: str
    weight: float


class DipTier(BaseModel):
    drop_pct: float
    buy_ratio: float


class StrategyParams(BaseModel):
    dip_tiers: list[DipTier] = [
        DipTier(drop_pct=5.0, buy_ratio=0.25),
        DipTier(drop_pct=10.0, buy_ratio=0.35),
        DipTier(drop_pct=20.0, buy_ratio=0.50),
        DipTier(drop_pct=30.0, buy_ratio=1.0),
    ]
    dip_cooldown_days: int = 5
    dip_lookback_days: int | None = None
    dip_base_buy_ratio: float = 0.0
    ma_window: int = 120
    ma_above_mult: float = 0.5
    ma_below_mult: float = 2.0
    ma_deep_drop_pct: float = 10.0
    ma_deep_cash_deploy_ratio: float = 0.0


class SimulateRequest(BaseModel):
    allocations: list[AllocationItem]
    start_date: str
    end_date: str
    currency: CurrencyType = "KRW"
    initial_capital: float = 10_000_000.0
    recurring_amount: float = 1_000_000.0
    frequency: FrequencyType = "monthly"
    strategy: StrategyType = "dca"
    strategy_params: StrategyParams = StrategyParams()
    fee_bps: float = 0.0
    rebalance_freq: RebalanceFreqType = "none"
    cash_interest_annual_pct: float = 0.0
    annual_contribution_growth_pct: float = 0.0
    take_profit_pct: float | None = None
    take_profit_sell_ratio: float = 0.5
    stop_loss_pct: float | None = None


class ResolvedAllocation(BaseModel):
    symbol: str
    name: str
    weight: float


class HoldingSnapshot(BaseModel):
    symbol: str
    shares: float
    price: float
    value: float
    cost_basis: float
    return_pct: float


class TimelinePoint(BaseModel):
    date: str
    equity: float
    deposited: float
    cash: float
    return_pct: float
    drawdown_pct: float
    holdings: list[HoldingSnapshot]


class TradeRecord(BaseModel):
    date: str
    symbol: str
    side: Literal["buy", "sell"] = "buy"
    amount: float
    price: float
    shares: float
    fee: float = 0.0
    reason: str
    reason_label: str


class SimulationSummary(BaseModel):
    strategy: StrategyType
    strategy_label: str
    total_deposited: float
    final_equity: float
    final_cash: float
    net_profit: float
    total_return_pct: float
    cagr_pct: float
    max_drawdown_pct: float
    buy_count: int
    sell_count: int = 0
    rebalance_count: int = 0
    total_fees_paid: float = 0.0
    total_interest_earned: float = 0.0
    peak_date: str
    peak_equity: float
    trough_date: str
    trough_drawdown_pct: float
    win_vs_dca_pct: float


class EndingCard(BaseModel):
    grade: EndingGrade
    title: str
    subtitle: str
    highlights: list[str]


class SelectedStrategyResult(BaseModel):
    summary: SimulationSummary
    ending: EndingCard
    timeline: list[TimelinePoint]
    trades: list[TradeRecord]


class EquityCurvePoint(BaseModel):
    date: str
    equity: float
    deposited: float


class StrategyComparisonItem(BaseModel):
    rank: int
    summary: SimulationSummary
    equity_curve: list[EquityCurvePoint]


class SimulateResponse(BaseModel):
    currency: CurrencyType
    effective_start_date: str
    effective_end_date: str
    notice: str | None = None
    allocations: list[ResolvedAllocation]
    selected: SelectedStrategyResult
    comparisons: list[StrategyComparisonItem]


# ==================== Phase 3: Historical Market Events & Search ====================

EventImpact = Literal["crash", "bull", "macro", "crisis"]
EventMarket = Literal["US", "KR", "GLOBAL"]
EventSourceType = Literal["historical", "briefing"]


class MarketEvent(BaseModel):
    id: str | None = None
    date: str
    title: str
    summary: str
    impact: EventImpact
    market: EventMarket
    source_type: EventSourceType = "historical"
    obsidian_uri: str | None = None
    rel_path: str | None = None


class BriefingDetailResponse(BaseModel):
    id: str
    date: str
    title: str
    summary: str
    impact: EventImpact
    market: EventMarket
    obsidian_uri: str | None = None
    rel_path: str | None = None
    excerpt: str


class EventsResponse(BaseModel):
    events: list[MarketEvent]


class SymbolSearchResult(BaseModel):
    symbol: str
    name: str
    market: Literal["US", "KR"]
    category: str = "주식"


class SymbolSearchResponse(BaseModel):
    results: list[SymbolSearchResult]


