import { describe, expect, it } from 'vitest';
import type { DailyBar, MarketEvent } from '../src/api/client';
import { resolveHeadlineForDate, synthesizeDailyPulseEvent } from '../src/engine/dailyNewsEngine';

const BARS: DailyBar[] = [
  { time: '2026-09-01', open: 100, high: 102, low: 99, close: 101, volume: 1000 },
  { time: '2026-09-02', open: 101, high: 103, low: 95, close: 96, volume: 1200 },
  { time: '2026-09-03', open: 96, high: 102, low: 95.5, close: 101.5, volume: 1100 },
];

const EVENTS: MarketEvent[] = [
  {
    id: '2026-09-01-morning',
    date: '2026-09-01',
    title: '📈 주식 브리핑 (2026-09-01)',
    summary: '유가 급등과 매파 발언으로 하락 마감.',
    impact: 'crisis',
    market: 'GLOBAL',
    source_type: 'briefing',
    obsidian_uri: 'obsidian://open?vault=Simbio&file=test',
  },
  {
    id: '2026-09-10-future',
    date: '2026-09-10',
    title: '미래 브리핑',
    summary: '보이면 안 됨',
    impact: 'bull',
    market: 'GLOBAL',
    source_type: 'briefing',
  },
];

describe('dailyNewsEngine', () => {
  it('prioritizes local briefing on matching dates and synthesizes daily market pulse on every other day', () => {
    const r1 = resolveHeadlineForDate(EVENTS, BARS, 'S&P 500', 'US', '2026-09-01');
    expect(r1.headline?.source_type).toBe('briefing');
    expect(r1.headline?.obsidian_uri).toContain('obsidian://');
    expect(r1.passedBriefings).toHaveLength(1); // future 2026-09-10 hidden

    // On 2026-09-02 (no curated event/briefing, -4.95% crash day), daily pulse must trigger automatically
    const r2 = resolveHeadlineForDate(EVENTS, BARS, 'S&P 500', 'US', '2026-09-02');
    expect(r2.headline?.source_type).toBe('daily_pulse');
    expect(r2.headline?.impact).toBe('crash');
    expect(r2.headline?.title).toContain('급락 경보');
    // Feed has 2 items (2026-09-02 pulse + 2026-09-01 briefing) -> 1+ per trading day!
    expect(r2.recentDailyFeed.length).toBe(2);
  });

  it('computes strong rally pulse cleanly without future lookahead', () => {
    const pulse = synthesizeDailyPulseEvent(BARS, 2, 'S&P 500', 'US');
    expect(pulse.impact).toBe('bull');
    expect(pulse.title).toContain('급등 랠리');
  });
});
