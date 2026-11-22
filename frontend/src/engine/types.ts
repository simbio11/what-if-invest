export type DataSourceTag =
  | 'local'
  | 'local_interpolated'
  | 'dukascopy'
  | 'yahoo_1h'
  | 'interpolated';

export type Timeframe = '1H' | '4H' | '1D' | '1W';

export interface ReplayBar {
  time: number; // UTC Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: DataSourceTag;
  isContext: boolean;
}

export type ReplayStatus = 'idle' | 'playing' | 'paused' | 'buffering' | 'ended';

export interface ReplaySnapshot {
  status: ReplayStatus;
  speedHoursPerSec: number;
  currentIndex: number;
  replayStartIndex: number;
  totalLoaded: number;
  hasMore: boolean;
  currentBar: ReplayBar | null;
  /** Currently forming candle during smooth playback, or currentBar when paused/idle. */
  liveBar: ReplayBar | null;
  /** Live interpolated UTC Unix epoch seconds reflecting sub-bar playback progress. */
  liveTimeSec: number | null;
  progressRatio: number;
}

export interface ReplayHooks {
  /** Called on 60fps frames with the forming right-most candle */
  onBarUpdate?: (formingBar: ReplayBar, subProgress: number) => void;
  /** Called exactly once when a 1h bar closes (Phase 2 strategy & Phase 3 manual trade hook) */
  onBarClose?: (closedBar: ReplayBar, index: number) => void;
  /** Called once when the selected replay range completes (Phase 3 ending report trigger) */
  onRangeEnd?: (lastBar: ReplayBar) => void;
  /** Called when remaining buffered bars <= prefetch threshold and hasMore is true */
  onNeedMoreBars?: () => void;
  /** Called when playback status or step changes */
  onStateChange?: (snapshot: ReplaySnapshot) => void;
}
