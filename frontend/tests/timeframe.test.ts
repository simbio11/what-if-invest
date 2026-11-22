import { describe, expect, it } from 'vitest';
import type { DailyBar } from '../src/api/client';
import type { ReplayBar } from '../src/engine/types';
import { TimeframeStream, buildTimeframeBars } from '../src/engine/timeframe';

// 2024-01-02 (Tue) US ET hourly bars (09:30..14:30 ET = 14:30..19:30 UTC)
const TUE_BARS: ReplayBar[] = [
  { time: 1704205800, open: 100, high: 102, low: 99, close: 101, volume: 10, source: 'interpolated', isContext: false },
  { time: 1704209400, open: 101, high: 104, low: 100, close: 103, volume: 10, source: 'interpolated', isContext: false },
  { time: 1704213000, open: 103, high: 105, low: 102, close: 102, volume: 10, source: 'interpolated', isContext: false },
  { time: 1704216600, open: 102, high: 103, low: 101, close: 102, volume: 10, source: 'interpolated', isContext: false },
  { time: 1704220200, open: 102, high: 106, low: 101, close: 105, volume: 10, source: 'interpolated', isContext: false },
  { time: 1704223800, open: 105, high: 107, low: 104, close: 106, volume: 10, source: 'interpolated', isContext: false },
];

// 2024-01-03 (Wed) 09:30 ET
const WED_BAR_0: ReplayBar = {
  time: 1704292200,
  open: 106,
  high: 110,
  low: 105,
  close: 109,
  volume: 15,
  source: 'interpolated',
  isContext: false,
};

const HISTORY_DAILY: DailyBar[] = [
  { time: '1927-12-30', open: 17.66, high: 17.66, low: 17.66, close: 17.66, volume: 0 },
  { time: '2024-01-01', open: 95, high: 101, low: 94, close: 100, volume: 50 }, // Mon of same week!
  { time: '2024-01-02', open: 100, high: 107, low: 99, close: 106, volume: 60 },
  { time: '2024-01-03', open: 106, high: 112, low: 105, close: 111, volume: 70 },
];

describe('timeframe aggregation', () => {
  it('aggregates 1H bars into 4H session buckets (morning & afternoon)', () => {
    const bars = buildTimeframeBars(HISTORY_DAILY, TUE_BARS, '4H', 'America/New_York');
    // 2 daily prefix bars (1927-12-30, 2024-01-01) + 2 4H buckets on 2024-01-02
    expect(bars).toHaveLength(4);
    expect(bars[0].time).toBeLessThan(0); // pre-1970
    const morning = bars[2];
    const afternoon = bars[3];
    // Morning (09:30, 10:30, 11:30, 12:30 ET -> indices 0..3)
    expect(morning.open).toBe(100);
    expect(morning.high).toBe(105);
    expect(morning.low).toBe(99);
    expect(morning.close).toBe(102);
    // Afternoon (13:30, 14:30 ET -> indices 4..5)
    expect(afternoon.open).toBe(102);
    expect(afternoon.high).toBe(107);
    expect(afternoon.low).toBe(101);
    expect(afternoon.close).toBe(106);
    expect(afternoon.time).toBeGreaterThan(morning.time);
  });

  it('aggregates 1H bars into 1D daily candles and merges live forming updates cleanly', () => {
    const stream = new TimeframeStream('1D', 'America/New_York');
    const initial = stream.reset(HISTORY_DAILY, TUE_BARS.slice(0, 2));
    // 1927-12-30, 2024-01-01, and partial 2024-01-02 (first 2 hours)
    expect(initial).toHaveLength(3);
    expect(initial[2].open).toBe(100);
    expect(initial[2].high).toBe(104);
    expect(initial[2].low).toBe(99);
    expect(initial[2].close).toBe(103);

    // Live forming preview of hour 3 (doesn't mutate committed state)
    const preview = stream.previewFormingBar({
      ...TUE_BARS[2],
      high: 108,
      low: 98,
      close: 107,
    });
    expect(preview.time).toBe(initial[2].time);
    expect(preview.open).toBe(100);
    expect(preview.high).toBe(108);
    expect(preview.low).toBe(98);
    expect(preview.close).toBe(107);

    // Next committed hour 3 with actual OHLC ignores preview spike
    const committed = stream.commitClosedBar(TUE_BARS[2]);
    expect(committed.time).toBe(initial[2].time);
    expect(committed.high).toBe(105);
    expect(committed.low).toBe(99);
    expect(committed.close).toBe(102);

    // Next day starts a brand new daily candle
    const wedCandle = stream.commitClosedBar(WED_BAR_0);
    expect(wedCandle.time).toBeGreaterThan(committed.time);
    expect(wedCandle.open).toBe(106);
    expect(wedCandle.high).toBe(110);
  });

  it('aggregates 1W weekly candles stitching Monday daily prefix with Tuesday/Wednesday replay bars', () => {
    const stream = new TimeframeStream('1W', 'America/New_York');
    const initial = stream.reset(HISTORY_DAILY, TUE_BARS);
    // 2 weekly candles: week of 1927-12-26, and week of 2024-01-01 (Mon prefix + Tue replay)
    expect(initial).toHaveLength(2);
    const week2024 = initial[1];
    expect(week2024.open).toBe(95); // Monday's open!
    expect(week2024.low).toBe(94); // Monday's low!
    expect(week2024.high).toBe(107); // Tuesday's high!
    expect(week2024.close).toBe(106); // Tuesday's close!

    // Wednesday bar merges into the SAME weekly candle
    const updatedWeek = stream.commitClosedBar(WED_BAR_0);
    expect(updatedWeek.time).toBe(week2024.time);
    expect(updatedWeek.open).toBe(95);
    expect(updatedWeek.high).toBe(110);
    expect(updatedWeek.low).toBe(94);
    expect(updatedWeek.close).toBe(109);
  });
});
