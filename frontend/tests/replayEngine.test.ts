import { describe, expect, it, vi } from 'vitest';
import { ReplayEngine } from '../src/engine/replayEngine';
import type { ReplayBar } from '../src/engine/types';

function makeBars(count: number, contextCount = 2, start = 1704198600): ReplayBar[] {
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

    // Simulate 1000ms in 20 steps of 50ms (below 250ms per-tick cap)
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
    const snap = engine.getSnapshot();
    expect(snap.liveBar).not.toBeNull();
    expect(snap.liveTimeSec).not.toBeNull();
    expect(snap.liveTimeSec!).toBeGreaterThan(snap.liveBar!.time);
    expect(snap.liveTimeSec!).toBeLessThan(snap.liveBar!.time + 3600);
  });

  it('fires onRangeEnd once when reaching the last bar with hasMore=false', () => {
    const onRangeEnd = vi.fn();
    const engine = new ReplayEngine({ onRangeEnd });
    engine.load(makeBars(5, 2), false);
    engine.play();

    // 3 replay bars at 6 bars/s = 500ms total; step in 200ms frames (under 250ms cap)
    for (let i = 0; i < 4; i++) {
      engine.tick(200);
    }

    expect(onRangeEnd).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().status).toBe('ended');
  });

  it('triggers onNeedMoreBars once when remaining buffer drops to <= 200 and resumes after appendBars', () => {
    const onNeedMoreBars = vi.fn();
    const engine = new ReplayEngine({ onNeedMoreBars });
    const firstBatch = makeBars(205, 2);
    engine.load(firstBatch, true);
    engine.play();

    // At 6 bars/s with 250ms cap per tick, 4 ticks of 250ms = 1000ms -> advances 6 bars (remaining = 197 <= 200)
    for (let i = 0; i < 4; i++) {
      engine.tick(250);
    }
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

  it('appends pre-1970 negative UTC timestamps properly on empty and populated buffers', () => {
    // 1928-01-03 14:30 UTC ≈ -1325237400 Unix seconds
    const pre1970Start = -1325237400;
    const engine = new ReplayEngine();
    engine.load([], true);

    const initialNegativeBars = makeBars(3, 1, pre1970Start);
    engine.appendBars(initialNegativeBars, true);
    expect(engine.getSnapshot().totalLoaded).toBe(3);

    const lastNegativeTime = initialNegativeBars[initialNegativeBars.length - 1].time;
    engine.appendBars(
      [
        // Duplicate timestamp should be skipped
        initialNegativeBars[initialNegativeBars.length - 1],
        // Newer negative timestamp (< -1) must still be appended
        {
          time: lastNegativeTime + 3600,
          open: 18,
          high: 19,
          low: 17.5,
          close: 18.5,
          volume: 500,
          source: 'interpolated',
          isContext: false,
        },
      ],
      false
    );

    expect(engine.getSnapshot().totalLoaded).toBe(4);
    expect(engine.getSnapshot().hasMore).toBe(false);
  });

  it('transitions from buffering to ended and fires onRangeEnd when final page appends 0 bars', () => {
    const onRangeEnd = vi.fn();
    const engine = new ReplayEngine({ onRangeEnd });
    engine.load(makeBars(5, 2), true);
    engine.play();

    // Advance past all 3 replay bars while hasMore=true -> enters buffering
    for (let i = 0; i < 4; i++) {
      engine.tick(200);
    }
    expect(engine.getSnapshot().status).toBe('buffering');

    engine.appendBars([], false);
    expect(engine.getSnapshot().status).toBe('ended');
    expect(onRangeEnd).toHaveBeenCalledTimes(1);
  });

  it('pauses when togglePlay is called during buffering', () => {
    const engine = new ReplayEngine();
    engine.load(makeBars(5, 2), true);
    engine.play();

    for (let i = 0; i < 4; i++) {
      engine.tick(200);
    }
    expect(engine.getSnapshot().status).toBe('buffering');

    engine.togglePlay();
    expect(engine.getSnapshot().status).toBe('paused');
  });

  it('recovers from buffering deadlock on failPrefetch() and retries onNeedMoreBars on play()', () => {
    const onNeedMoreBars = vi.fn();
    const engine = new ReplayEngine({ onNeedMoreBars });
    const initial = makeBars(5, 2);
    engine.load(initial, true);
    engine.play();

    // Advance past all 3 replay bars -> enters buffering and triggers first prefetch
    for (let i = 0; i < 4; i++) {
      engine.tick(200);
    }
    expect(engine.getSnapshot().status).toBe('buffering');
    expect(onNeedMoreBars).toHaveBeenCalledTimes(1);

    // Prefetch fails while buffering -> transitions to paused so user can retry
    engine.failPrefetch();
    expect(engine.getSnapshot().status).toBe('paused');

    // Clicking Play enters buffering and retries onNeedMoreBars
    engine.play();
    expect(engine.getSnapshot().status).toBe('buffering');
    expect(onNeedMoreBars).toHaveBeenCalledTimes(2);

    // Successful retry resumes playing
    const lastTime = initial[initial.length - 1].time;
    engine.appendBars(makeBars(2, 0, lastTime + 3600), false);
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('pauses at buffer edge without spamming retries when failPrefetch() happens during playback', () => {
    const onNeedMoreBars = vi.fn();
    const engine = new ReplayEngine({ onNeedMoreBars });
    const initial = makeBars(205, 2);
    engine.load(initial, true);
    engine.play();

    // Advance 6 bars so remaining = 197 <= 200 -> triggers prefetch once
    for (let i = 0; i < 4; i++) {
      engine.tick(250);
    }
    engine.tick(100);
    expect(onNeedMoreBars).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().status).toBe('playing');

    // Prefetch fails while still playing with buffered bars left
    engine.failPrefetch();
    expect(engine.getSnapshot().status).toBe('playing');

    // Drain remaining 197 bars without spamming retries on every frame
    for (let i = 0; i < 200; i++) {
      engine.tick(200);
      if (engine.getSnapshot().status === 'paused') break;
    }

    expect(engine.getSnapshot().status).toBe('paused');
    expect(engine.getSnapshot().currentIndex).toBe(205);
    expect(onNeedMoreBars).toHaveBeenCalledTimes(1);

    // Clicking Play at buffer edge retries onNeedMoreBars cleanly
    engine.play();
    expect(engine.getSnapshot().status).toBe('buffering');
    expect(onNeedMoreBars).toHaveBeenCalledTimes(2);
  });
});
