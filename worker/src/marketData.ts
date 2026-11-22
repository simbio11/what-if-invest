import { interpolateDailyBar } from './interpolator';
import { getSymbolSpec, listPresets, safeSymbol, type PresetSpec } from './presets';

export type DataSourceTag =
  | 'local'
  | 'local_interpolated'
  | 'dukascopy'
  | 'yahoo_1h'
  | 'interpolated';

export interface DailyBar {
  time: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ReplayBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: DataSourceTag;
  is_context: boolean;
}

export interface HourlyRow {
  time: number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface SeedColumnar {
  d: string[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
}

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface WorkerEnv {
  ASSETS: Fetcher;
}

const dailyMemCache = new Map<string, { fetchedAt: number; bars: DailyBar[]; notice: string | null }>();
const hourlyMemCache = new Map<string, { fetchedAt: number; byDate: Map<string, HourlyRow[]> }>();
const localUploadStore = new Map<
  string,
  { granularity: 'hourly' | 'daily'; daily?: DailyBar[]; hourly?: Map<string, HourlyRow[]> }
>();

const CACHE_TTL_MS = 6 * 3600 * 1000;

function epochToLocalDate(epochSec: number, timezone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(epochSec * 1000));
}

function normalizeDailyBars(bars: DailyBar[]): DailyBar[] {
  const byDate = new Map<string, DailyBar>();
  for (const b of bars) {
    if (
      !b.time ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.open <= 0 ||
      b.high <= 0 ||
      b.low <= 0 ||
      b.close <= 0
    ) {
      continue;
    }
    const high = Math.max(b.open, b.high, b.low, b.close);
    const low = Math.min(b.open, b.high, b.low, b.close);
    byDate.set(b.time, {
      time: b.time,
      open: Number(b.open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(b.close.toFixed(4)),
      volume: Number((Number.isFinite(b.volume) ? Math.max(0, b.volume) : 0).toFixed(2)),
    });
  }
  return Array.from(byDate.values()).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

async function fetchSeedDaily(env: WorkerEnv, spec: PresetSpec): Promise<DailyBar[]> {
  const slug = spec.seed_slug;
  if (!slug) return [];
  try {
    const res = await env.ASSETS.fetch(new Request(`https://assets.local/seed-data/${slug}.json`));
    if (!res.ok) return [];
    const data = (await res.json()) as SeedColumnar;
    const out: DailyBar[] = [];
    for (let i = 0; i < data.d.length; i += 1) {
      out.push({
        time: data.d[i],
        open: data.o[i],
        high: data.h[i],
        low: data.l[i],
        close: data.c[i],
        volume: data.v[i] ?? 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchYahooChart(
  yahooSymbol: string,
  params: string
): Promise<{ timestamps: number[]; quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] } } | null> {
  const urls = [
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?${params}`,
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?${params}`,
  ];
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        cf: { cacheTtl: 21600, cacheEverything: true } as RequestInitCfProperties,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: (number | null)[];
                high?: (number | null)[];
                low?: (number | null)[];
                close?: (number | null)[];
                volume?: (number | null)[];
              }>;
            };
          }>;
        };
      };
      const result = json?.chart?.result?.[0];
      const ts = result?.timestamp;
      const q = result?.indicators?.quote?.[0];
      if (!ts || !q || ts.length === 0) continue;
      return {
        timestamps: ts,
        quote: {
          open: q.open ?? [],
          high: q.high ?? [],
          low: q.low ?? [],
          close: q.close ?? [],
          volume: q.volume ?? [],
        },
      };
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchYahooDaily(spec: PresetSpec, period1Sec?: number): Promise<DailyBar[]> {
  const nowSec = Math.floor(Date.now() / 1000);
  const p1 = period1Sec ?? -2208988800; // 1900-01-01
  const chart = await fetchYahooChart(
    spec.yahoo_symbol,
    `period1=${p1}&period2=${nowSec}&interval=1d&includePrePost=false`
  );
  if (!chart) return [];
  const bars: DailyBar[] = [];
  for (let i = 0; i < chart.timestamps.length; i += 1) {
    const o = chart.quote.open[i];
    const h = chart.quote.high[i];
    const l = chart.quote.low[i];
    const c = chart.quote.close[i];
    if (o == null || h == null || l == null || c == null) continue;
    bars.push({
      time: epochToLocalDate(chart.timestamps[i], spec.timezone),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: chart.quote.volume[i] ?? 0,
    });
  }
  return normalizeDailyBars(bars);
}

async function fetchStooqDaily(stooqSymbol: string): Promise<DailyBar[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(
      `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol.toLowerCase())}&i=d`,
      {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0' },
        cf: { cacheTtl: 21600, cacheEverything: true } as RequestInitCfProperties,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const text = await res.text();
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) return [];
    const bars: DailyBar[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i].split(',');
      if (cols.length < 5) continue;
      bars.push({
        time: cols[0].trim(),
        open: Number(cols[1]),
        high: Number(cols[2]),
        low: Number(cols[3]),
        close: Number(cols[4]),
        volume: Number(cols[5] ?? 0) || 0,
      });
    }
    return normalizeDailyBars(bars);
  } catch {
    return [];
  }
}

async function fetchYahooHourlyRecent(spec: PresetSpec): Promise<Map<string, HourlyRow[]>> {
  const cached = hourlyMemCache.get(spec.symbol);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.byDate;
  }
  const byDate = new Map<string, HourlyRow[]>();
  const chart = await fetchYahooChart(spec.yahoo_symbol, 'range=730d&interval=1h&includePrePost=false');
  if (chart) {
    for (let i = 0; i < chart.timestamps.length; i += 1) {
      const o = chart.quote.open[i];
      const h = chart.quote.high[i];
      const l = chart.quote.low[i];
      const c = chart.quote.close[i];
      if (o == null || h == null || l == null || c == null || o <= 0 || c <= 0) continue;
      const t = Math.floor(chart.timestamps[i]);
      const d = epochToLocalDate(t, spec.timezone);
      const row: HourlyRow = {
        time: t,
        date: d,
        open: Number(o.toFixed(4)),
        high: Number(Math.max(o, h, l, c).toFixed(4)),
        low: Number(Math.min(o, h, l, c).toFixed(4)),
        close: Number(c.toFixed(4)),
        volume: Number((chart.quote.volume[i] ?? 0).toFixed(2)),
      };
      const list = byDate.get(d);
      if (list) list.push(row);
      else byDate.set(d, [row]);
    }
    for (const [d, list] of byDate.entries()) {
      list.sort((a, b) => a.time - b.time);
      byDate.set(d, list);
    }
  }
  hourlyMemCache.set(spec.symbol, { fetchedAt: Date.now(), byDate });
  return byDate;
}

export async function getDailyBarsForSymbol(
  env: WorkerEnv,
  symbol: string
): Promise<{ spec: PresetSpec; bars: DailyBar[]; notice: string | null }> {
  const spec = getSymbolSpec(symbol);
  const local = localUploadStore.get(spec.symbol);

  const mem = dailyMemCache.get(spec.symbol);
  let baseBars: DailyBar[] = [];
  let notice: string | null = null;

  if (mem && Date.now() - mem.fetchedAt < CACHE_TTL_MS) {
    baseBars = mem.bars;
    notice = mem.notice;
  } else {
    const seed = await fetchSeedDaily(env, spec);
    if (seed.length > 0) {
      // Seed is instant & reliable; top up only recent tail from Yahoo when reachable
      const lastSeedMs = Date.parse(`${seed[seed.length - 1].time}T00:00:00Z`);
      const staleDays = (Date.now() - lastSeedMs) / 86_400_000;
      if (staleDays > 2) {
        const delta = await fetchYahooDaily(spec, Math.floor(lastSeedMs / 1000) - 86400 * 5);
        baseBars = delta.length > 0 ? normalizeDailyBars([...seed, ...delta]) : seed;
      } else {
        baseBars = seed;
      }
    } else {
      const yahoo = await fetchYahooDaily(spec);
      if (yahoo.length > 0) {
        baseBars = yahoo;
      } else if (spec.stooq_symbol) {
        baseBars = await fetchStooqDaily(spec.stooq_symbol);
      } else {
        // Fallback try stooq US ticker
        const stooqGuess = spec.market === 'US' ? `${spec.symbol.toLowerCase()}.us` : spec.symbol.toLowerCase();
        baseBars = await fetchStooqDaily(stooqGuess);
      }
    }
    if (baseBars.length > 0) {
      dailyMemCache.set(spec.symbol, { fetchedAt: Date.now(), bars: baseBars, notice });
    }
  }

  let merged = baseBars;
  if (local?.daily && local.daily.length > 0) {
    merged = normalizeDailyBars([...baseBars, ...local.daily]);
  }
  if (merged.length === 0) {
    throw new ApiHttpError(404, 'SYMBOL_NOT_FOUND', `심볼 '${spec.symbol}'의 시장 데이터를 찾을 수 없습니다.`);
  }
  return { spec, bars: merged, notice };
}

export function listSymbolsResponse() {
  const symbols = listPresets().map((spec) => {
    const mem = dailyMemCache.get(spec.symbol);
    return {
      symbol: spec.symbol,
      name: spec.name,
      market: spec.market,
      timezone: spec.timezone,
      is_preset: true,
      has_local_data: localUploadStore.has(spec.symbol),
      min_date: mem?.bars[0]?.time ?? spec.known_min_date ?? null,
      max_date: mem?.bars[mem.bars.length - 1]?.time ?? null,
    };
  });
  return { symbols };
}

export async function getOverviewResponse(env: WorkerEnv, symbol: string) {
  const { spec, bars, notice } = await getDailyBarsForSymbol(env, symbol);
  const minD = bars[0].time;
  const maxD = bars[bars.length - 1].time;
  const cutoffDate = new Date(Date.now() - 720 * 86_400_000).toISOString().slice(0, 10);
  const coverage =
    maxD < cutoffDate
      ? [{ from_date: minD, to_date: maxD, source: 'interpolated' as DataSourceTag }]
      : minD >= cutoffDate
        ? [{ from_date: minD, to_date: maxD, source: 'yahoo_1h' as DataSourceTag }]
        : [
            { from_date: minD, to_date: cutoffDate, source: 'interpolated' as DataSourceTag },
            { from_date: cutoffDate, to_date: maxD, source: 'yahoo_1h' as DataSourceTag },
          ];
  return {
    symbol: spec.symbol,
    name: spec.name,
    market: spec.market,
    timezone: spec.timezone,
    min_date: minD,
    max_date: maxD,
    bars,
    coverage,
    notice,
  };
}

function lowerBoundDate(bars: DailyBar[], target: string): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundDate(bars: DailyBar[], target: string): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export async function getReplayBarsResponse(
  env: WorkerEnv,
  params: {
    symbol: string;
    start: string;
    end?: string | null;
    contextDays: number;
    cursor?: string | null;
    limitBars: number;
  }
) {
  if (params.end && params.start > params.end) {
    throw new ApiHttpError(400, 'INVALID_DATE_RANGE', '시작일은 종료일보다 이후일 수 없습니다.');
  }
  const { spec, bars: daily } = await getDailyBarsForSymbol(env, params.symbol);
  const maxAvail = daily[daily.length - 1].time;
  const effectiveEnd = params.end ? (params.end < maxAvail ? params.end : maxAvail) : maxAvail;

  if (params.start > maxAvail) {
    throw new ApiHttpError(
      400,
      'INVALID_DATE_RANGE',
      `시작일(${params.start})이 가용 최신일(${maxAvail}) 이후입니다.`
    );
  }

  const startIdx = lowerBoundDate(daily, params.start);
  if (startIdx >= daily.length) {
    throw new ApiHttpError(400, 'INVALID_DATE_RANGE', `시작일(${params.start}) 이후 거래 데이터가 없습니다.`);
  }
  const actualStartDate = daily[startIdx].time;
  const endIdx = upperBoundDate(daily, effectiveEnd) - 1;
  if (endIdx < startIdx) {
    throw new ApiHttpError(400, 'INVALID_DATE_RANGE', '지정한 구간에 거래일이 없습니다.');
  }

  let fetchStartIdx: number;
  if (!params.cursor) {
    fetchStartIdx = Math.max(0, startIdx - Math.max(0, params.contextDays));
  } else {
    fetchStartIdx = lowerBoundDate(daily, params.cursor);
    if (fetchStartIdx > endIdx) {
      return {
        symbol: spec.symbol,
        timezone: spec.timezone,
        replay_start_time: null,
        bars: [],
        next_cursor: null,
        has_more: false,
      };
    }
  }

  const targetDays = Math.max(1, Math.floor((params.limitBars + 5) / 6));
  const chunkEndIdx = Math.min(endIdx, fetchStartIdx + targetDays - 1);
  const hasMore = chunkEndIdx < endIdx;
  const nextCursor = hasMore ? daily[chunkEndIdx + 1].time : null;
  const chunkDaily = daily.slice(fetchStartIdx, chunkEndIdx + 1);

  const local = localUploadStore.get(spec.symbol);
  const yahooCutoff = new Date(Date.now() - 730 * 86_400_000).toISOString().slice(0, 10);
  const needsYahoo1h = chunkDaily.some((r) => r.time >= yahooCutoff && !local?.hourly?.has(r.time));
  const yahooByDate = needsYahoo1h ? await fetchYahooHourlyRecent(spec) : new Map<string, HourlyRow[]>();

  const outBars: ReplayBar[] = [];
  let replayStartTime: number | null = null;
  let lastTime: number | null = null;

  for (const row of chunkDaily) {
    const isCtx = !params.cursor && row.time < actualStartDate;
    let dayRows: HourlyRow[];
    let source: DataSourceTag;

    const localH = local?.hourly?.get(row.time);
    const yahooH = yahooByDate.get(row.time);
    if (localH && localH.length > 0) {
      dayRows = localH;
      source = 'local';
    } else if (yahooH && yahooH.length > 0) {
      dayRows = yahooH;
      source = 'yahoo_1h';
    } else {
      dayRows = interpolateDailyBar(
        spec.symbol,
        row.time,
        row.open,
        row.high,
        row.low,
        row.close,
        row.volume,
        spec.timezone
      );
      source = local?.daily ? 'local_interpolated' : 'interpolated';
    }

    for (const b of dayRows) {
      if (lastTime !== null && b.time <= lastTime) continue;
      lastTime = b.time;
      if (!isCtx && replayStartTime === null) replayStartTime = b.time;
      outBars.push({
        time: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        source,
        is_context: isCtx,
      });
    }
  }

  return {
    symbol: spec.symbol,
    timezone: spec.timezone,
    replay_start_time: replayStartTime,
    bars: outBars,
    next_cursor: nextCursor,
    has_more: hasMore,
  };
}

export function handleCsvUpload(symbol: string, filename: string, text: string) {
  const spec = getSymbolSpec(symbol);
  if (!filename.toLowerCase().endsWith('.csv')) {
    throw new ApiHttpError(
      422,
      'INVALID_FILE_SCHEMA',
      '클라우드 배포 버전에서는 .csv 파일 업로드를 지원합니다.'
    );
  }
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new ApiHttpError(422, 'INVALID_FILE_SCHEMA', 'CSV 파일에 데이터 행이 부족합니다.');
  }
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const findCol = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));
  const iTime = findCol(['timestamp', 'datetime', 'date', 'time']);
  const iOpen = findCol(['open', 'o']);
  const iHigh = findCol(['high', 'h']);
  const iLow = findCol(['low', 'l']);
  const iClose = findCol(['close', 'c']);
  const iVol = findCol(['volume', 'vol', 'v']);

  if (iTime < 0 || iOpen < 0 || iHigh < 0 || iLow < 0 || iClose < 0) {
    throw new ApiHttpError(
      422,
      'INVALID_FILE_SCHEMA',
      '필수 컬럼(date/datetime, open, high, low, close)이 누락되었습니다.'
    );
  }

  const parsed: Array<{ ts: number; date: string; o: number; h: number; l: number; c: number; v: number }> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const rawT = cols[iTime];
    const o = Number(cols[iOpen]);
    const h = Number(cols[iHigh]);
    const l = Number(cols[iLow]);
    const c = Number(cols[iClose]);
    const v = iVol >= 0 ? Number(cols[iVol]) || 0 : 0;
    if (!Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c) || o <= 0 || l <= 0 || h < l) {
      throw new ApiHttpError(422, 'INVALID_FILE_SCHEMA', `${i + 1}행의 가격 값이 올바르지 않습니다.`);
    }
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(rawT) ? Date.parse(`${rawT}T00:00:00Z`) : Date.parse(rawT);
    if (!Number.isFinite(ms)) {
      throw new ApiHttpError(422, 'INVALID_FILE_SCHEMA', `${i + 1}행의 날짜를 파싱할 수 없습니다: ${rawT}`);
    }
    const ts = Math.floor(ms / 1000);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawT) ? rawT : epochToLocalDate(ts, spec.timezone);
    parsed.push({ ts, date, o, h, l, c, v });
  }
  parsed.sort((a, b) => a.ts - b.ts);
  const diffs: number[] = [];
  for (let i = 1; i < parsed.length; i += 1) {
    const d = parsed[i].ts - parsed[i - 1].ts;
    if (d > 0) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const medianDiff = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 86400;
  const granularity: 'hourly' | 'daily' = medianDiff < 12 * 3600 ? 'hourly' : 'daily';

  const existing = localUploadStore.get(spec.symbol) ?? { granularity };
  if (granularity === 'daily') {
    existing.daily = normalizeDailyBars(
      parsed.map((p) => ({ time: p.date, open: p.o, high: p.h, low: p.l, close: p.c, volume: p.v }))
    );
  } else {
    const map = new Map<string, HourlyRow[]>();
    for (const p of parsed) {
      const row: HourlyRow = { time: p.ts, date: p.date, open: p.o, high: p.h, low: p.l, close: p.c, volume: p.v };
      const list = map.get(p.date);
      if (list) list.push(row);
      else map.set(p.date, [row]);
    }
    existing.hourly = map;
  }
  localUploadStore.set(spec.symbol, existing);

  return {
    symbol: spec.symbol,
    granularity,
    rows_imported: parsed.length,
    from_date: parsed[0].date,
    to_date: parsed[parsed.length - 1].date,
    safe_slug: safeSymbol(spec.symbol),
  };
}
