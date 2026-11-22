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
};
