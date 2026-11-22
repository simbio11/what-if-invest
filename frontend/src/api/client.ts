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

export type StrategyType = 'dca' | 'lump_sum' | 'dip_buy' | 'ma_weighted';
export type FrequencyType = 'daily' | 'weekly' | 'monthly';
export type RebalanceFreqType = 'none' | 'monthly' | 'quarterly' | 'yearly';
export type CurrencyType = 'KRW' | 'USD';
export type EndingGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface AllocationItem {
  symbol: string;
  weight: number;
}

export interface DipTier {
  drop_pct: number;
  buy_ratio: number;
}

export interface StrategyParams {
  dip_tiers: DipTier[];
  dip_cooldown_days: number;
  dip_lookback_days?: number | null;
  dip_base_buy_ratio?: number;
  ma_window: number;
  ma_above_mult: number;
  ma_below_mult: number;
  ma_deep_drop_pct?: number;
  ma_deep_cash_deploy_ratio?: number;
}

export interface SimulateRequest {
  allocations: AllocationItem[];
  start_date: string;
  end_date: string;
  currency: CurrencyType;
  initial_capital: number;
  recurring_amount: number;
  frequency: FrequencyType;
  strategy: StrategyType;
  strategy_params: StrategyParams;
  fee_bps?: number;
  rebalance_freq?: RebalanceFreqType;
  cash_interest_annual_pct?: number;
  annual_contribution_growth_pct?: number;
  take_profit_pct?: number | null;
  take_profit_sell_ratio?: number;
  stop_loss_pct?: number | null;
}

export interface ResolvedAllocation {
  symbol: string;
  name: string;
  weight: number;
}

export interface HoldingSnapshot {
  symbol: string;
  shares: number;
  price: number;
  value: number;
  cost_basis: number;
  return_pct: number;
}

export interface TimelinePoint {
  date: string;
  equity: number;
  deposited: number;
  cash: number;
  return_pct: number;
  drawdown_pct: number;
  holdings: HoldingSnapshot[];
}

export interface TradeRecord {
  date: string;
  symbol: string;
  side?: 'buy' | 'sell';
  amount: number;
  price: number;
  shares: number;
  fee?: number;
  reason: string;
  reason_label: string;
}

export interface SimulationSummary {
  strategy: StrategyType;
  strategy_label: string;
  total_deposited: number;
  final_equity: number;
  final_cash: number;
  net_profit: number;
  total_return_pct: number;
  cagr_pct: number;
  max_drawdown_pct: number;
  buy_count: number;
  sell_count?: number;
  rebalance_count?: number;
  total_fees_paid?: number;
  total_interest_earned?: number;
  peak_date: string;
  peak_equity: number;
  trough_date: string;
  trough_drawdown_pct: number;
  win_vs_dca_pct: number;
}

export interface EndingCard {
  grade: EndingGrade;
  title: string;
  subtitle: string;
  highlights: string[];
}

export interface SelectedStrategyResult {
  summary: SimulationSummary;
  ending: EndingCard;
  timeline: TimelinePoint[];
  trades: TradeRecord[];
}

export interface EquityCurvePoint {
  date: string;
  equity: number;
  deposited: number;
}

export interface StrategyComparisonItem {
  rank: number;
  summary: SimulationSummary;
  equity_curve: EquityCurvePoint[];
}

export interface SimulateResponse {
  currency: CurrencyType;
  effective_start_date: string;
  effective_end_date: string;
  notice: string | null;
  allocations: ResolvedAllocation[];
  selected: SelectedStrategyResult;
  comparisons: StrategyComparisonItem[];
}

export type EventImpact = 'crash' | 'bull' | 'macro' | 'crisis';
export type EventMarket = 'US' | 'KR' | 'GLOBAL';
export type EventSourceType = 'historical' | 'briefing' | 'daily_pulse';

export interface MarketEvent {
  id?: string | null;
  date: string;
  title: string;
  summary: string;
  impact: EventImpact;
  market: EventMarket;
  source_type?: EventSourceType;
  obsidian_uri?: string | null;
  rel_path?: string | null;
}

export interface BriefingDetailResponse {
  id: string;
  date: string;
  title: string;
  summary: string;
  impact: EventImpact;
  market: EventMarket;
  obsidian_uri?: string | null;
  rel_path?: string | null;
  excerpt: string;
}

export interface SymbolSearchResult {
  symbol: string;
  name: string;
  market: 'US' | 'KR';
  category: string;
}

/** Structured error thrown when a backend REST API call returns a non-2xx response. */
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

  async simulatePortfolio(req: SimulateRequest): Promise<SimulateResponse> {
    const res = await fetch('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    return parseResponse<SimulateResponse>(res);
  },

  async fetchEvents(params?: {
    start?: string;
    end?: string;
    market?: 'US' | 'KR' | 'GLOBAL';
  }): Promise<MarketEvent[]> {
    const query = new URLSearchParams();
    if (params?.start) query.set('start', params.start);
    if (params?.end) query.set('end', params.end);
    if (params?.market) query.set('market', params.market);
    const qs = query.toString();
    const res = await fetch(`/api/events${qs ? `?${qs}` : ''}`);
    const body = await parseResponse<{ events: MarketEvent[] }>(res);
    return body.events;
  },

  async fetchBriefingDetail(id: string): Promise<BriefingDetailResponse> {
    const res = await fetch(`/api/briefings/${encodeURIComponent(id)}`);
    return parseResponse<BriefingDetailResponse>(res);
  },

  async searchSymbols(q: string): Promise<SymbolSearchResult[]> {
    const res = await fetch(`/api/symbols/search?q=${encodeURIComponent(q)}`);
    const body = await parseResponse<{ results: SymbolSearchResult[] }>(res);
    return body.results;
  },
};
