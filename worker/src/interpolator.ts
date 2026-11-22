export interface InterpolatedBar {
  time: number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const US_SLOTS: ReadonlyArray<[number, number]> = [
  [9, 30],
  [10, 30],
  [11, 30],
  [12, 30],
  [13, 30],
  [14, 30],
];

const KR_SLOTS: ReadonlyArray<[number, number]> = [
  [9, 0],
  [10, 0],
  [11, 0],
  [12, 0],
  [13, 0],
  [14, 0],
];

const U_VOL_WEIGHTS = [0.24, 0.16, 0.12, 0.12, 0.15, 0.21] as const;

const tzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = tzFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    tzFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

/** Converts a wall-clock (year, month, day, hour, minute) in `timezone` into UTC Unix seconds. */
function zonedWallClockToUtcSec(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string
): number {
  if (timezone === 'Asia/Seoul') {
    // KST has fixed UTC+9 offset (no DST in modern data)
    return Math.floor(Date.UTC(year, month - 1, day, hour - 9, minute, 0) / 1000);
  }
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = targetUtc + 5 * 3600 * 1000; // start near EST (-5)
  const fmt = getTzFormatter(timezone);
  for (let iter = 0; iter < 2; iter += 1) {
    const parts = fmt.formatToParts(new Date(guess));
    const vals: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') vals[p.type] = Number(p.value);
    }
    const asUtc = Date.UTC(
      vals.year,
      vals.month - 1,
      vals.day,
      vals.hour === 24 ? 0 : vals.hour,
      vals.minute,
      vals.second
    );
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return Math.floor(guess / 1000);
}

/** Fast deterministic FNV-1a + Mulberry32 PRNG seeded by `SYMBOL:YYYY-MM-DD`. */
function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function interpolateDailyBar(
  symbol: string,
  dateStr: string,
  openP: number,
  highP: number,
  lowP: number,
  closeP: number,
  volume: number,
  timezone: string
): InterpolatedBar[] {
  const o = Number(openP);
  const c = Number(closeP);
  const h = Math.max(Number(highP), o, c);
  const l = Math.min(Number(lowP), o, c);
  const v = Math.max(0, Number(volume) || 0);

  const [y, m, d] = dateStr.split('-').map(Number);
  const slots = timezone === 'Asia/Seoul' ? KR_SLOTS : US_SLOTS;
  const timestamps = slots.map(([hr, min]) => zonedWallClockToUtcSec(y, m, d, hr, min, timezone));

  const span = h - l;
  if (span <= 1e-12) {
    return timestamps.map((ts, i) => ({
      time: ts,
      date: dateStr,
      open: o,
      high: o,
      low: o,
      close: o,
      volume: Number((v * U_VOL_WEIGHTS[i]).toFixed(2)),
    }));
  }

  const rng = createSeededRng(`${symbol.toUpperCase()}:${dateStr}`);
  const uniform = (a: number, b: number) => a + (b - a) * rng();

  const earlySlot = rng() < 0.5 ? 1 : 2;
  const lateSlot = rng() < 0.5 ? 3 : 4;
  const bullish = c >= o;
  const lowSlot = bullish ? earlySlot : lateSlot;
  const highSlot = bullish ? lateSlot : earlySlot;

  const anchors = new Map<number, number>([
    [0, o],
    [6, c],
    [lowSlot, clamp(l + span * uniform(0.05, 0.22), l, h)],
    [highSlot, clamp(h - span * uniform(0.05, 0.22), l, h)],
  ]);

  const known = Array.from(anchors.keys()).sort((a, b) => a - b);
  const points = new Array<number>(7).fill(0);
  for (const idx of known) points[idx] = anchors.get(idx)!;

  for (let j = 0; j < known.length - 1; j += 1) {
    const left = known[j];
    const right = known[j + 1];
    for (let k = left + 1; k < right; k += 1) {
      const t = (k - left) / (right - left);
      const interp = points[left] + (points[right] - points[left]) * t;
      const jitter = uniform(-0.12, 0.12) * span;
      points[k] = clamp(interp + jitter, l, h);
    }
  }

  const bars: InterpolatedBar[] = [];
  for (let i = 0; i < 6; i += 1) {
    const bo = points[i];
    const bc = points[i + 1];
    const bodyHi = Math.max(bo, bc);
    const bodyLo = Math.min(bo, bc);
    let bh = clamp(bodyHi + uniform(0.02, 0.15) * span, bodyHi, h);
    let bl = clamp(bodyLo - uniform(0.02, 0.15) * span, l, bodyLo);
    if (i === highSlot) bh = h;
    if (i === lowSlot) bl = l;
    bars.push({
      time: timestamps[i],
      date: dateStr,
      open: Number(bo.toFixed(4)),
      high: Number(bh.toFixed(4)),
      low: Number(bl.toFixed(4)),
      close: Number(bc.toFixed(4)),
      volume: Number((v * U_VOL_WEIGHTS[i]).toFixed(2)),
    });
  }

  bars[0].open = o;
  bars[5].close = c;
  for (let i = 1; i < 6; i += 1) {
    bars[i].open = bars[i - 1].close;
  }
  for (const b of bars) {
    b.high = Math.min(h, Math.max(b.high, b.open, b.close));
    b.low = Math.max(l, Math.min(b.low, b.open, b.close));
  }
  bars[highSlot].high = h;
  bars[lowSlot].low = l;
  return bars;
}
