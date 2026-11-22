import type { ReplayBar, ReplayHooks, ReplaySnapshot, ReplayStatus } from './types';

const PREFETCH_THRESHOLD = 200;
const SMOOTH_SPEED_LIMIT = 12;

function buildFormingBar(bar: ReplayBar, t: number): ReplayBar {
  const clamped = Math.max(0.01, Math.min(0.999, t));
  const bullish = bar.close >= bar.open;
  const firstExtreme = bullish ? bar.low : bar.high;
  const secondExtreme = bullish ? bar.high : bar.low;

  let price: number;
  if (clamped < 0.3) {
    const p = clamped / 0.3;
    price = bar.open + (firstExtreme - bar.open) * p;
  } else if (clamped < 0.75) {
    const p = (clamped - 0.3) / 0.45;
    price = firstExtreme + (secondExtreme - firstExtreme) * p;
  } else {
    const p = (clamped - 0.75) / 0.25;
    price = secondExtreme + (bar.close - secondExtreme) * p;
  }

  let high = Math.max(bar.open, price);
  let low = Math.min(bar.open, price);
  if (clamped >= 0.3) {
    high = Math.max(high, firstExtreme);
    low = Math.min(low, firstExtreme);
  }
  if (clamped >= 0.75) {
    high = Math.max(high, secondExtreme);
    low = Math.min(low, secondExtreme);
  }

  return {
    ...bar,
    high: Math.min(bar.high, high),
    low: Math.max(bar.low, low),
    close: price,
    volume: bar.volume * clamped,
  };
}

/** Pure TypeScript bar-by-bar replay state machine independent of React and chart libraries. */
export class ReplayEngine {
  private bars: ReplayBar[] = [];
  private replayStartIndex = 0;
  private currentIndex = 0; // next bar index to be revealed/closed
  private subProgress = 0;
  private formingBar: ReplayBar | null = null;
  private speedHoursPerSec = 6;
  private status: ReplayStatus = 'idle';
  private hasMore = false;
  private prefetchRequested = false;
  private prefetchFailed = false;
  private hooks: ReplayHooks;

  constructor(hooks: ReplayHooks = {}) {
    this.hooks = hooks;
  }

  setHooks(hooks: ReplayHooks): void {
    this.hooks = hooks;
  }

  load(bars: ReplayBar[], hasMore: boolean): void {
    this.bars = bars.slice();
    const firstReplay = this.bars.findIndex((b) => !b.isContext);
    this.replayStartIndex = firstReplay === -1 ? this.bars.length : firstReplay;
    this.currentIndex = this.replayStartIndex;
    this.subProgress = 0;
    this.formingBar = null;
    this.hasMore = hasMore;
    this.prefetchRequested = false;
    this.prefetchFailed = false;
    this.status = this.bars.length > 0 ? 'paused' : 'idle';
    this.emitState();
  }

  appendBars(newBars: ReplayBar[], hasMore: boolean): void {
    // Use null sentinel instead of -1 so pre-1970 negative Unix epoch timestamps are never skipped.
    let lastTime: number | null = this.bars.length > 0 ? this.bars[this.bars.length - 1].time : null;
    for (const b of newBars) {
      if (lastTime === null || b.time > lastTime) {
        this.bars.push(b);
        lastTime = b.time;
      }
    }
    this.hasMore = hasMore;
    this.prefetchRequested = false;
    this.prefetchFailed = false;
    if (this.status === 'buffering') {
      if (this.currentIndex < this.bars.length) {
        this.status = 'playing';
      } else if (!this.hasMore) {
        this.handleBufferEdge();
        return;
      }
    }
    this.emitState();
  }

  /** Record a failed pagination prefetch and recover from any unrecoverable buffering wait. */
  failPrefetch(): void {
    this.prefetchFailed = true;
    if (this.status === 'buffering') {
      this.status = 'paused';
      this.prefetchRequested = false;
      this.prefetchFailed = false;
      this.emitState();
    } else if (this.status !== 'playing' && this.currentIndex >= this.bars.length) {
      this.prefetchRequested = false;
      this.prefetchFailed = false;
    }
  }

  play(): void {
    if (this.bars.length === 0) return;
    if (this.status === 'ended') {
      this.resetToStart();
    }
    if (this.currentIndex >= this.bars.length && this.hasMore) {
      if (this.prefetchFailed) {
        this.prefetchFailed = false;
        this.prefetchRequested = false;
      }
      this.status = 'buffering';
      this.maybeTriggerPrefetch();
      this.emitState();
      return;
    }
    this.status = 'playing';
    this.emitState();
  }

  pause(): void {
    if (this.status === 'playing' || this.status === 'buffering') {
      this.status = 'paused';
      this.emitState();
    }
  }

  togglePlay(): void {
    if (this.status === 'playing' || this.status === 'buffering') {
      this.pause();
    } else {
      this.play();
    }
  }

  setSpeed(hoursPerSec: number): void {
    this.speedHoursPerSec = Math.max(0.5, Math.min(180, hoursPerSec));
    this.emitState();
  }

  resetToStart(): void {
    this.currentIndex = this.replayStartIndex;
    this.subProgress = 0;
    this.formingBar = null;
    if (this.prefetchFailed) {
      this.prefetchFailed = false;
      this.prefetchRequested = false;
    }
    this.status = this.bars.length > 0 ? 'paused' : 'idle';
    this.emitState();
  }

  stepForward(): ReplayBar | null {
    if (this.currentIndex >= this.bars.length) return null;
    this.pause();
    this.subProgress = 0;
    this.formingBar = null;
    const bar = this.bars[this.currentIndex];
    this.currentIndex += 1;
    this.hooks.onBarClose?.(bar, this.currentIndex - 1);
    this.maybeTriggerPrefetch();
    if (this.currentIndex >= this.bars.length && !this.hasMore) {
      this.status = 'ended';
      this.hooks.onRangeEnd?.(bar);
    }
    this.emitState();
    return bar;
  }

  stepBackward(): void {
    if (this.currentIndex <= this.replayStartIndex) return;
    this.pause();
    this.subProgress = 0;
    this.formingBar = null;
    this.currentIndex -= 1;
    if (this.status === 'ended') {
      this.status = 'paused';
    }
    this.emitState();
  }

  tick(deltaMs: number): void {
    if (this.status !== 'playing' || deltaMs <= 0) return;
    if (this.currentIndex >= this.bars.length) {
      this.formingBar = null;
      this.handleBufferEdge();
      return;
    }

    const cappedDelta = Math.min(deltaMs, 250);
    this.subProgress += (cappedDelta / 1000) * this.speedHoursPerSec;

    while (this.subProgress >= 1.0 && this.currentIndex < this.bars.length) {
      const closed = this.bars[this.currentIndex];
      this.currentIndex += 1;
      this.subProgress -= 1.0;
      this.formingBar = null;
      this.hooks.onBarClose?.(closed, this.currentIndex - 1);
    }

    this.maybeTriggerPrefetch();

    if (this.currentIndex >= this.bars.length) {
      this.subProgress = 0;
      this.formingBar = null;
      this.handleBufferEdge();
      return;
    }

    if (this.speedHoursPerSec <= SMOOTH_SPEED_LIMIT && this.subProgress > 0) {
      const forming = buildFormingBar(this.bars[this.currentIndex], this.subProgress);
      this.formingBar = forming;
      this.hooks.onBarUpdate?.(forming, this.subProgress);
    } else {
      this.formingBar = null;
    }
    this.emitState();
  }

  getVisibleBars(): ReplayBar[] {
    return this.bars.slice(0, this.currentIndex);
  }

  getSnapshot(): ReplaySnapshot {
    const activeIdx = Math.min(Math.max(0, this.currentIndex - 1), this.bars.length - 1);
    const replaySpan = Math.max(1, this.bars.length - this.replayStartIndex);
    const done = Math.max(0, this.currentIndex - this.replayStartIndex);
    const closedBar = this.bars.length > 0 ? this.bars[activeIdx] : null;
    const liveBar = this.formingBar ?? closedBar;
    const liveTimeSec = this.formingBar
      ? this.formingBar.time + Math.floor(Math.max(0, Math.min(0.999, this.subProgress)) * 3600)
      : closedBar
        ? closedBar.time
        : null;
    return {
      status: this.status,
      speedHoursPerSec: this.speedHoursPerSec,
      currentIndex: this.currentIndex,
      replayStartIndex: this.replayStartIndex,
      totalLoaded: this.bars.length,
      hasMore: this.hasMore,
      currentBar: closedBar,
      liveBar,
      liveTimeSec,
      progressRatio: Math.min(1, done / replaySpan),
    };
  }

  private maybeTriggerPrefetch(): void {
    const remaining = this.bars.length - this.currentIndex;
    if (this.hasMore && !this.prefetchRequested && remaining <= PREFETCH_THRESHOLD) {
      this.prefetchRequested = true;
      this.hooks.onNeedMoreBars?.();
    }
  }

  private handleBufferEdge(): void {
    if (this.hasMore) {
      if (this.prefetchFailed) {
        this.status = 'paused';
        this.prefetchRequested = false;
        this.prefetchFailed = false;
        this.emitState();
        return;
      }
      this.status = 'buffering';
      this.maybeTriggerPrefetch();
      this.emitState();
    } else if (this.status !== 'ended') {
      this.status = 'ended';
      const last = this.bars[this.bars.length - 1];
      if (last) {
        this.hooks.onRangeEnd?.(last);
      }
      this.emitState();
    }
  }

  private emitState(): void {
    this.hooks.onStateChange?.(this.getSnapshot());
  }
}
