import type { DailyBar } from '../api/client';
import type { ReplayBar, Timeframe } from './types';

export const TIMEFRAME_OPTIONS: ReadonlyArray<{ value: Timeframe; short: string; label: string }> = [
  { value: '1H', short: '1H', label: '1시간봉' },
  { value: '4H', short: '4H', label: '4시간봉' },
  { value: '1D', short: '일', label: '일봉' },
  { value: '1W', short: '주', label: '주봉' },
];

export function timeframeLabel(tf: Timeframe): string {
  return TIMEFRAME_OPTIONS.find((o) => o.value === tf)?.label ?? tf;
}

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const hourFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getDateFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = dateFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

function getHourFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = hourFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    hourFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

export function epochToLocalDate(epochSec: number, timezone: string): string {
  return getDateFormatter(timezone).format(new Date(epochSec * 1000));
}

export function dateStrToUtcEpoch(dateStr: string): number {
  const parts = dateStr.split('-');
  return Math.floor(
    Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 0, 0, 0) / 1000
  );
}

/** Returns YYYY-MM-DD of the Monday for the ISO week containing dateStr. */
export function getWeekMondayDateStr(dateStr: string): string {
  const parts = dateStr.split('-');
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  const dow = d.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + offsetToMonday);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface BucketDescriptor {
  key: string;
  time: number;
}

function getReplayBarBucket(
  bar: ReplayBar,
  timeframe: Timeframe,
  timezone: string
): BucketDescriptor {
  if (timeframe === '1H') {
    return { key: String(bar.time), time: bar.time };
  }
  const localDate = epochToLocalDate(bar.time, timezone);
  if (timeframe === '4H') {
    const hour = Number(getHourFormatter(timezone).format(new Date(bar.time * 1000)));
    const half = hour < 13 ? 0 : 1;
    return { key: `${localDate}:${half}`, time: bar.time };
  }
  if (timeframe === '1D') {
    return { key: localDate, time: dateStrToUtcEpoch(localDate) };
  }
  const monday = getWeekMondayDateStr(localDate);
  return { key: monday, time: dateStrToUtcEpoch(monday) };
}

function mergeBar(existing: ReplayBar, incoming: ReplayBar): ReplayBar {
  return {
    ...existing,
    high: Math.max(existing.high, incoming.high),
    low: Math.min(existing.low, incoming.low),
    close: incoming.close,
    volume: existing.volume + incoming.volume,
    source: incoming.source,
    isContext: existing.isContext && incoming.isContext,
  };
}

function dailyToReplayBar(d: DailyBar, timeSec: number): ReplayBar {
  return {
    time: timeSec,
    open: d.open,
    high: d.high,
    low: d.low,
    close: d.close,
    volume: d.volume,
    source: 'interpolated',
    isContext: true,
  };
}

/**
 * Stateful O(1)-per-tick aggregator that maintains the full historical prefix + visible replay bars
 * in the selected timeframe (`1H`, `4H`, `1D`, `1W`), supporting both live forming-bar previews
 * and finalized bar commits without re-scanning full history on every animation frame.
 */
export class TimeframeStream {
  private timeframe: Timeframe;
  private timezone: string;
  private lastKey: string | null = null;
  private lastBar: ReplayBar | null = null;

  constructor(timeframe: Timeframe, timezone: string) {
    this.timeframe = timeframe;
    this.timezone = timezone;
  }

  configure(timeframe: Timeframe, timezone: string): void {
    this.timeframe = timeframe;
    this.timezone = timezone;
  }

  reset(overviewBars: DailyBar[], visibleReplayBars: ReplayBar[]): ReplayBar[] {
    this.lastKey = null;
    this.lastBar = null;
    if (visibleReplayBars.length === 0) {
      return [];
    }

    const firstReplayTime = visibleReplayBars[0].time;
    const firstReplayDate = epochToLocalDate(firstReplayTime, this.timezone);
    const out: ReplayBar[] = [];

    // 1. Add historical daily prefix strictly before the first hourly replay bar's date
    for (const d of overviewBars) {
      if (d.time >= firstReplayDate) {
        break;
      }
      if (this.timeframe === '1W') {
        const monday = getWeekMondayDateStr(d.time);
        const weekEpoch = dateStrToUtcEpoch(monday);
        const bar = dailyToReplayBar(d, weekEpoch);
        if (this.lastKey === monday && this.lastBar) {
          this.lastBar = mergeBar(this.lastBar, bar);
          out[out.length - 1] = this.lastBar;
        } else if (this.lastBar === null || weekEpoch > this.lastBar.time) {
          this.lastKey = monday;
          this.lastBar = bar;
          out.push(bar);
        }
      } else {
        const dayEpoch = dateStrToUtcEpoch(d.time);
        if (!Number.isFinite(dayEpoch) || dayEpoch >= firstReplayTime) {
          continue;
        }
        if (this.lastBar !== null && dayEpoch <= this.lastBar.time) {
          continue;
        }
        const bar = dailyToReplayBar(d, dayEpoch);
        this.lastKey = d.time;
        this.lastBar = bar;
        out.push(bar);
      }
    }

    // 2. Append visible replay hourly bars aggregated into the target timeframe
    for (const rBar of visibleReplayBars) {
      const bucket = getReplayBarBucket(rBar, this.timeframe, this.timezone);
      if (this.lastKey === bucket.key && this.lastBar) {
        this.lastBar = mergeBar(this.lastBar, rBar);
        out[out.length - 1] = this.lastBar;
      } else {
        const nextBar: ReplayBar = { ...rBar, time: bucket.time };
        if (this.lastBar !== null && nextBar.time <= this.lastBar.time) {
          // Defensive monotonic guard
          continue;
        }
        this.lastKey = bucket.key;
        this.lastBar = nextBar;
        out.push(nextBar);
      }
    }

    return out;
  }

  /** Preview a forming 1H tick without mutating the committed tail candle. */
  previewFormingBar(forming1hBar: ReplayBar): ReplayBar {
    const bucket = getReplayBarBucket(forming1hBar, this.timeframe, this.timezone);
    if (this.lastKey === bucket.key && this.lastBar) {
      return mergeBar(this.lastBar, forming1hBar);
    }
    return { ...forming1hBar, time: bucket.time };
  }

  /** Commit a finalized 1H bar into the tail candle (or open a new bucket). */
  commitClosedBar(closed1hBar: ReplayBar): ReplayBar {
    const bucket = getReplayBarBucket(closed1hBar, this.timeframe, this.timezone);
    if (this.lastKey === bucket.key && this.lastBar) {
      this.lastBar = mergeBar(this.lastBar, closed1hBar);
      return this.lastBar;
    }
    const nextBar: ReplayBar = { ...closed1hBar, time: bucket.time };
    this.lastKey = bucket.key;
    this.lastBar = nextBar;
    return nextBar;
  }
}

export function buildTimeframeBars(
  overviewBars: DailyBar[],
  visibleReplayBars: ReplayBar[],
  timeframe: Timeframe,
  timezone: string
): ReplayBar[] {
  return new TimeframeStream(timeframe, timezone).reset(overviewBars, visibleReplayBars);
}
