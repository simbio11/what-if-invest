import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  App,
  buildHistoricalPrefix,
  createRequestGuard,
  epochToDateStr,
  resolveDefaultStartDate,
  runAtomicRangeLoad,
  runAtomicSymbolLoad,
} from './App';
import { ReplayEngine } from './engine/replayEngine';
import { EndingModal } from './components/EndingModal';
import { GameModePanel } from './components/GameModePanel';
import { MainReplayChart, toCandlestickPoint, toLinePoint } from './components/MainReplayChart';
import { NewsTickerBar, filterPassedEvents } from './components/NewsTickerBar';
import {
  OverviewMinimap,
  computeSpoilerMaskPct,
  parseMinimapClickTime,
} from './components/OverviewMinimap';
import { PlaybackBar } from './components/PlaybackBar';
import { SimulatorPanel } from './components/SimulatorPanel';
import { TopBar, formatClock, formatClockWithWeekday, sourceLabel } from './components/TopBar';
import { UploadModal } from './components/UploadModal';
import type { DailyBar, MarketEvent, OverviewResponse, SimulateResponse, SymbolInfo } from './api/client';
import {
  advanceManualGameDate,
  createManualGame,
  executeManualBuy,
  finalizePlayerBattle,
} from './engine/manualGameEngine';
import { computeLiveHudSnapshot } from './engine/simulationSync';
import type { ReplayBar } from './engine/types';

const SAMPLE_SYMBOLS: SymbolInfo[] = [
  {
    symbol: '^GSPC',
    name: 'S&P 500',
    market: 'US',
    timezone: 'America/New_York',
    is_preset: true,
    has_local_data: false,
    min_date: '1928-01-03',
    max_date: '2026-11-20',
  },
  {
    symbol: '^KS11',
    name: 'KOSPI',
    market: 'KR',
    timezone: 'Asia/Seoul',
    is_preset: true,
    has_local_data: false,
    min_date: '1997-07-01',
    max_date: '2026-11-20',
  },
];

const SAMPLE_BAR: ReplayBar = {
  time: 1704205800, // 2024-01-02 14:30:00 UTC = 09:30 ET
  open: 4745.2,
  high: 4752.8,
  low: 4740.1,
  close: 4750.5,
  volume: 120000,
  source: 'dukascopy',
  isContext: false,
};

const SAMPLE_DAILY_BARS: DailyBar[] = [
  { time: '2020-01-02', open: 3240, high: 3260, low: 3235, close: 3257, volume: 100 },
  { time: '2020-01-03', open: 3250, high: 3255, low: 3220, close: 3234, volume: 100 },
  { time: '2020-01-06', open: 3225, high: 3248, low: 3214, close: 3246, volume: 100 },
];

describe('Trading terminal pure helpers', () => {
  it('formats clocks and dates accurately including pre-1970 negative timestamps', () => {
    // 1928-01-03 14:30:00 UTC -> 09:30 ET
    const pre1970 = -1325237400;
    expect(formatClock(pre1970, 'America/New_York')).toBe('1928-01-03 09:30 ET');
    expect(epochToDateStr(pre1970, 'America/New_York')).toBe('1928-01-03');

    // 2024-01-02 00:00:00 UTC -> 09:00 KST
    expect(formatClock(1704153600, 'Asia/Seoul')).toBe('2024-01-02 09:00 KST');
    expect(epochToDateStr(1704153600, 'Asia/Seoul')).toBe('2024-01-02');
  });

  it('maps all DataSourceTag variants to Korean source labels and badge classes', () => {
    expect(sourceLabel('local')).toEqual({ text: '로컬 1h', cls: 'local' });
    expect(sourceLabel('local_interpolated')).toEqual({ text: '로컬 일봉 보간', cls: 'local' });
    expect(sourceLabel('dukascopy')).toEqual({ text: '실제 1h · Dukascopy', cls: 'real' });
    expect(sourceLabel('yahoo_1h')).toEqual({ text: '실제 1h · Yahoo', cls: 'real' });
    expect(sourceLabel('interpolated')).toEqual({ text: '일봉 보간 (OHLC)', cls: 'interp' });
  });

  it('converts ReplayBar to Lightweight Charts v5 candlestick and line points', () => {
    expect(toCandlestickPoint(SAMPLE_BAR)).toEqual({
      time: SAMPLE_BAR.time,
      open: SAMPLE_BAR.open,
      high: SAMPLE_BAR.high,
      low: SAMPLE_BAR.low,
      close: SAMPLE_BAR.close,
    });
    expect(toLinePoint(SAMPLE_BAR)).toEqual({
      time: SAMPLE_BAR.time,
      value: SAMPLE_BAR.close,
    });
  });

  it('parses minimap click time from ISO strings and BusinessDay objects', () => {
    expect(parseMinimapClickTime('2008-09-15')).toBe('2008-09-15');
    expect(parseMinimapClickTime({ year: 2008, month: 9, day: 5 })).toBe('2008-09-05');
    expect(parseMinimapClickTime(undefined)).toBeNull();
    expect(parseMinimapClickTime({ invalid: true })).toBeNull();
  });

  it('computes spoiler mask percentage for overview minimap', () => {
    expect(computeSpoilerMaskPct(SAMPLE_DAILY_BARS, '2020-01-02', false)).toBe(0);
    expect(computeSpoilerMaskPct(SAMPLE_DAILY_BARS, '2020-01-02', true)).toBe(100);
    expect(computeSpoilerMaskPct(SAMPLE_DAILY_BARS, '2020-01-03', true)).toBe(50);
    expect(computeSpoilerMaskPct(SAMPLE_DAILY_BARS, '2020-01-06', true)).toBe(0);
    expect(computeSpoilerMaskPct(SAMPLE_DAILY_BARS, '2025-01-01', true)).toBe(0);
    expect(computeSpoilerMaskPct([], '2020-01-02', true)).toBe(0);
  });

  it('resolves default start date to 2008-09-01 when available, else ~70% history or min_date', () => {
    const with2008: OverviewResponse = {
      symbol: '^GSPC',
      name: 'S&P 500',
      market: 'US',
      timezone: 'America/New_York',
      min_date: '1928-01-03',
      max_date: '2026-11-20',
      bars: SAMPLE_DAILY_BARS,
      coverage: [],
      notice: null,
    };
    expect(resolveDefaultStartDate(with2008)).toBe('2008-09-01');

    const recentOnly: OverviewResponse = {
      ...with2008,
      min_date: '2020-01-02',
      max_date: '2020-01-06',
    };
    // Math.floor(3 * 0.7) = 2 -> '2020-01-06'
    expect(resolveDefaultStartDate(recentOnly)).toBe('2020-01-06');

    const emptyBars: OverviewResponse = {
      ...recentOnly,
      bars: [],
    };
    expect(resolveDefaultStartDate(emptyBars)).toBe('2020-01-02');
  });

  it('cancels stale in-flight symbol, minimap, and pagination responses via monotonic request guard', async () => {
    const guard = createRequestGuard();
    const applied: string[] = [];

    // Request 1 starts (e.g. symbol A), then Request 2 supersedes it (e.g. symbol B or minimap click)
    const req1 = guard.next();
    expect(guard.isCurrent(req1)).toBe(true);
    expect(guard.current()).toBe(req1);

    const req2 = guard.next();
    expect(req2).toBeGreaterThan(req1);
    expect(guard.isCurrent(req1)).toBe(false);
    expect(guard.isCurrent(req2)).toBe(true);

    // Snapshot active request ID for pagination belonging to req2
    const pageReqFor2 = guard.current();

    // Out-of-order async completion: req1 resolves after req2
    await Promise.all([
      Promise.resolve('stale-symbol-A').then((v) => {
        if (guard.isCurrent(req1)) applied.push(v);
      }),
      Promise.resolve('fresh-symbol-B').then((v) => {
        if (guard.isCurrent(req2)) applied.push(v);
      }),
      Promise.resolve('page-for-B').then((v) => {
        if (guard.isCurrent(pageReqFor2)) applied.push(v);
      }),
    ]);

    expect(applied).toEqual(['fresh-symbol-B', 'page-for-B']);

    // Superseding with req3 (minimap click) invalidates any in-flight pagination from req2
    const req3 = guard.next();
    expect(guard.isCurrent(pageReqFor2)).toBe(false);
    expect(guard.isCurrent(req3)).toBe(true);
  });

  it('commits symbol and range transitions atomically and preserves prior state on failure', async () => {
    const guard = createRequestGuard();
    const engine = new ReplayEngine();

    const gspcOverview: OverviewResponse = {
      symbol: '^GSPC',
      name: 'S&P 500',
      market: 'US',
      timezone: 'America/New_York',
      min_date: '2000-01-03',
      max_date: '2024-01-05',
      bars: SAMPLE_DAILY_BARS,
      coverage: [],
      notice: null,
    };
    const ks11Overview: OverviewResponse = {
      symbol: '^KS11',
      name: 'KOSPI',
      market: 'KR',
      timezone: 'Asia/Seoul',
      min_date: '2015-01-02',
      max_date: '2024-01-05',
      bars: SAMPLE_DAILY_BARS,
      coverage: [],
      notice: null,
    };
    const gspcBars: ReplayBar[] = [
      { ...SAMPLE_BAR, isContext: true },
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 3600, close: 4760, isContext: false },
    ];

    const state = {
      activeSymbol: '^GSPC',
      overview: gspcOverview as OverviewResponse | null,
      overviewRef: gspcOverview as OverviewResponse | null,
      startDate: '2008-09-01',
      endDate: '2024-01-05',
      rangeRef: { symbol: '^GSPC', start: '2008-09-01', end: '2024-01-05' },
      nextCursorRef: 'cursor-gspc' as string | null,
      loading: false,
      errors: [] as unknown[],
    };
    engine.load(gspcBars, true);

    // 1) Switching to ^KS11 fails at fetchReplayBars AFTER fetchOverview resolves:
    //    must revert activeSymbol to ^GSPC and keep overview/dates/rangeRef/nextCursorRef/engine intact.
    const okSwitch = await runAtomicSymbolLoad('^KS11', {
      guard,
      fetchOverview: vi.fn().mockResolvedValue(ks11Overview),
      fetchReplayBars: vi.fn().mockRejectedValue(new Error('503 replay error')),
      setLoading: (v) => {
        state.loading = v;
      },
      onStart: (sym) => {
        state.activeSymbol = sym;
        engine.pause();
      },
      onCommit: (ov, start, end, res) => {
        state.overviewRef = ov;
        state.overview = ov;
        state.activeSymbol = ov.symbol;
        state.startDate = start;
        state.endDate = end;
        state.rangeRef = { symbol: ov.symbol, start, end };
        state.nextCursorRef = res.next_cursor;
        engine.load(res.bars, res.has_more);
      },
      onRollback: (err) => {
        state.activeSymbol = state.overviewRef?.symbol ?? state.activeSymbol;
        state.errors.push(err);
      },
    });

    expect(okSwitch).toBe(false);
    expect(state.loading).toBe(false);
    expect(state.activeSymbol).toBe('^GSPC');
    expect(state.overview?.symbol).toBe('^GSPC');
    expect(state.overviewRef?.symbol).toBe('^GSPC');
    expect(state.startDate).toBe('2008-09-01');
    expect(state.endDate).toBe('2024-01-05');
    expect(state.rangeRef).toEqual({ symbol: '^GSPC', start: '2008-09-01', end: '2024-01-05' });
    expect(state.nextCursorRef).toBe('cursor-gspc');
    expect(engine.getSnapshot().totalLoaded).toBe(2);
    expect(state.errors).toHaveLength(1);

    // 2) Minimap/range change failure must NOT mutate startDate, endDate, rangeRef, or nextCursorRef
    const okRangeFail = await runAtomicRangeLoad(
      { symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06', autoStart: true },
      {
        guard,
        fetchReplayBars: vi.fn().mockRejectedValue(new Error('network error')),
        setLoading: (v) => {
          state.loading = v;
        },
        onCommit: (res) => {
          state.startDate = '2020-01-02';
          state.endDate = '2020-01-06';
          state.rangeRef = { symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06' };
          state.nextCursorRef = res.next_cursor;
          engine.load(res.bars, res.has_more);
        },
        onError: (err) => state.errors.push(err),
      }
    );

    expect(okRangeFail).toBe(false);
    expect(state.startDate).toBe('2008-09-01');
    expect(state.endDate).toBe('2024-01-05');
    expect(state.rangeRef).toEqual({ symbol: '^GSPC', start: '2008-09-01', end: '2024-01-05' });
    expect(state.nextCursorRef).toBe('cursor-gspc');
    expect(state.errors).toHaveLength(2);

    // 3) Successful range load commits atomically
    const newRangeBars: ReplayBar[] = [
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 7200, isContext: true },
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 10800, isContext: false },
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 14400, isContext: false },
    ];
    const okRangeSuccess = await runAtomicRangeLoad(
      { symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06', autoStart: false },
      {
        guard,
        fetchReplayBars: vi.fn().mockResolvedValue({
          symbol: '^GSPC',
          timezone: 'America/New_York',
          replay_start_time: newRangeBars[1].time,
          bars: newRangeBars,
          next_cursor: 'cursor-new',
          has_more: false,
        }),
        setLoading: (v) => {
          state.loading = v;
        },
        onCommit: (res) => {
          state.startDate = '2020-01-02';
          state.endDate = '2020-01-06';
          state.rangeRef = { symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06' };
          state.nextCursorRef = res.next_cursor;
          engine.load(res.bars, res.has_more);
        },
        onError: (err) => state.errors.push(err),
      }
    );

    expect(okRangeSuccess).toBe(true);
    expect(state.startDate).toBe('2020-01-02');
    expect(state.endDate).toBe('2020-01-06');
    expect(state.rangeRef).toEqual({ symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06' });
    expect(state.nextCursorRef).toBe('cursor-new');
    expect(engine.getSnapshot().totalLoaded).toBe(3);

    // 4) Successful symbol switch holds overview/range/cursor untouched until fetchReplayBars resolves
    let resolveReplay!: (val: {
      symbol: string;
      timezone: string;
      replay_start_time: number | null;
      bars: ReplayBar[];
      next_cursor: string | null;
      has_more: boolean;
    }) => void;
    const deferredReplay = new Promise<{
      symbol: string;
      timezone: string;
      replay_start_time: number | null;
      bars: ReplayBar[];
      next_cursor: string | null;
      has_more: boolean;
    }>((resolve) => {
      resolveReplay = resolve;
    });
    const ks11Bars: ReplayBar[] = [
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 18000, close: 2600, isContext: true },
      { ...SAMPLE_BAR, time: SAMPLE_BAR.time + 21600, close: 2610, isContext: false },
    ];
    const symbolLoadPromise = runAtomicSymbolLoad('^KS11', {
      guard,
      fetchOverview: vi.fn().mockResolvedValue(ks11Overview),
      fetchReplayBars: vi.fn().mockReturnValue(deferredReplay),
      setLoading: (v) => {
        state.loading = v;
      },
      onStart: (sym) => {
        state.activeSymbol = sym;
        engine.pause();
      },
      onCommit: (ov, start, end, res) => {
        state.overviewRef = ov;
        state.overview = ov;
        state.activeSymbol = ov.symbol;
        state.startDate = start;
        state.endDate = end;
        state.rangeRef = { symbol: ov.symbol, start, end };
        state.nextCursorRef = res.next_cursor;
        engine.load(res.bars, res.has_more);
      },
      onRollback: (err) => {
        state.activeSymbol = state.overviewRef?.symbol ?? state.activeSymbol;
        state.errors.push(err);
      },
    });

    // Wait one microtask tick for fetchOverview to finish while fetchReplayBars is still pending
    await Promise.resolve();
    await Promise.resolve();
    expect(state.overview?.symbol).toBe('^GSPC');
    expect(state.overviewRef?.symbol).toBe('^GSPC');
    expect(state.startDate).toBe('2020-01-02');
    expect(state.endDate).toBe('2020-01-06');
    expect(state.rangeRef).toEqual({ symbol: '^GSPC', start: '2020-01-02', end: '2020-01-06' });
    expect(state.nextCursorRef).toBe('cursor-new');

    resolveReplay({
      symbol: '^KS11',
      timezone: 'Asia/Seoul',
      replay_start_time: ks11Bars[1].time,
      bars: ks11Bars,
      next_cursor: 'cursor-ks11',
      has_more: true,
    });
    const okSwitchSuccess = await symbolLoadPromise;
    expect(okSwitchSuccess).toBe(true);
    expect(state.activeSymbol).toBe('^KS11');
    expect(state.overview?.symbol).toBe('^KS11');
    expect(state.overviewRef?.symbol).toBe('^KS11');
    expect(state.startDate).toBe('2020-01-06');
    expect(state.endDate).toBe('2024-01-05');
    expect(state.rangeRef).toEqual({ symbol: '^KS11', start: '2020-01-06', end: '2024-01-05' });
    expect(state.nextCursorRef).toBe('cursor-ks11');
    expect(engine.getSnapshot().totalLoaded).toBe(2);
    expect(engine.getSnapshot().hasMore).toBe(true);
  });
  it('builds strictly ascending historical daily prefix strictly before the first replay bar', () => {
    const history: DailyBar[] = [
      { time: '1927-12-30', open: 17.66, high: 17.66, low: 17.66, close: 17.66, volume: 0 },
      { time: '2024-01-01', open: 4700, high: 4720, low: 4690, close: 4710, volume: 500 },
      { time: '2024-01-02', open: 4745, high: 4755, low: 4730, close: 4750, volume: 900 },
      { time: '2024-01-03', open: 4750, high: 4760, low: 4740, close: 4755, volume: 800 },
    ];
    // SAMPLE_BAR is 2024-01-02 09:30 ET (1704205800)
    const prefix = buildHistoricalPrefix(history, [SAMPLE_BAR], 'America/New_York');
    expect(prefix).toHaveLength(2);
    expect(prefix[0].time).toBeLessThan(0); // pre-1970 1927-12-30
    expect(prefix[1].time).toBeGreaterThan(prefix[0].time);
    expect(prefix[1].time).toBeLessThan(SAMPLE_BAR.time);
    expect(prefix.every((b) => b.isContext)).toBe(true);

    // KST check: 2024-01-02 09:00 KST is 2024-01-02 00:00:00 UTC (1704153600)
    const krFirstBar: ReplayBar = { ...SAMPLE_BAR, time: 1704153600 };
    const krPrefix = buildHistoricalPrefix(history, [krFirstBar], 'Asia/Seoul');
    expect(krPrefix).toHaveLength(2);
    expect(krPrefix[1].time).toBeLessThan(krFirstBar.time);
  });
});

describe('Trading terminal components SSR markup', () => {
  it('renders TopBar with preset symbols, timeframe selector, live clock with weekday, price change, and source badge', () => {
    // 2024-01-02 09:45 ET (+15 min into bar)
    const liveSec = SAMPLE_BAR.time + 900;
    expect(formatClockWithWeekday(liveSec, 'America/New_York')).toBe('2024-01-02 (화) 09:45 ET');

    const html = renderToStaticMarkup(
      <TopBar
        symbols={SAMPLE_SYMBOLS}
        activeSymbol="^GSPC"
        timezone="America/New_York"
        currentBar={SAMPLE_BAR}
        liveTimeSec={liveSec}
        isPlaying={true}
        referenceClose={4700.0}
        timeframe="4H"
        chartMode="candlestick"
        onSelectSymbol={() => {}}
        onChangeTimeframe={() => {}}
        onChangeChartMode={() => {}}
        onOpenUpload={() => {}}
      />
    );
    expect(html).toContain('S&amp;P 500');
    expect(html).toContain('KOSPI');
    expect(html).toContain('2024-01-02 (화) 09:45 ET');
    expect(html).toContain('4,750.50');
    expect(html).toContain('(+1.07%)');
    expect(html).toContain('price-display up');
    expect(html).toContain('실제 1h · Dukascopy');
    expect(html).toContain('1H');
    expect(html).toContain('4H');
    expect(html).toContain('일');
    expect(html).toContain('주');
    expect(html).toContain('캔들');
  });

  it('renders PlaybackBar with transport controls, speed presets, progress bar, and date inputs', () => {
    const html = renderToStaticMarkup(
      <PlaybackBar
        status="paused"
        speedHoursPerSec={6}
        progressRatio={0.42}
        startDate="2008-09-01"
        endDate="2026-11-20"
        minDate="1928-01-03"
        maxDate="2026-11-20"
        autoPlayOnClick={true}
        onTogglePlay={() => {}}
        onStepBack={() => {}}
        onStepForward={() => {}}
        onReset={() => {}}
        onChangeSpeed={() => {}}
        onApplyRange={() => {}}
        onToggleAutoPlay={() => {}}
      />
    );
    expect(html).toContain('재생');
    expect(html).toContain('6h/s ★');
    expect(html).toContain('1주/s');
    expect(html).toContain('1달/s');
    expect(html).toContain('2008-09-01');
    expect(html).toContain('클릭 즉시재생');
    expect(html).toContain('42%');
  });

  it('renders MainReplayChart overlay HUD with live clock and timeframe, OverviewMinimap, UploadModal, and App shell', () => {
    const chartHtml = renderToStaticMarkup(
      <MainReplayChart
        symbolName="S&P 500"
        minDate="1927-12-30"
        timezone="America/New_York"
        timeframe="1W"
        currentBar={SAMPLE_BAR}
        liveTimeSec={SAMPLE_BAR.time + 1800}
        isPlaying={true}
        chartMode="candlestick"
        loading={true}
      />
    );
    expect(chartHtml).toContain('main-chart-stage');
    expect(chartHtml).toContain('S&amp;P 500');
    expect(chartHtml).toContain('주봉');
    expect(chartHtml).toContain('2024-01-02 (화) 10:00 ET');
    expect(chartHtml).toContain('PLAYING');
    expect(chartHtml).toContain('1927-12-30');
    expect(chartHtml).toContain('전체 과거 보기');
    expect(chartHtml).toContain('현재 구간 확대');
    expect(chartHtml).toContain('불러오는 중...');

    const minimapHtml = renderToStaticMarkup(
      <OverviewMinimap
        bars={SAMPLE_DAILY_BARS}
        minDate="2020-01-02"
        maxDate="2020-01-06"
        currentDateStr="2020-01-03"
        onSelectDate={() => {}}
      />
    );
    expect(minimapHtml).toContain('전체 역사 타임라인 (2020-01-02 ~ 2020-01-06)');
    expect(minimapHtml).toContain('스포일러 방지');

    const modalHtml = renderToStaticMarkup(
      <UploadModal symbol="^GSPC" onClose={() => {}} onUploaded={() => {}} />
    );
    expect(modalHtml).toContain('로컬 CSV / Parquet 업로드 (^GSPC)');

    const appHtml = renderToStaticMarkup(<App />);
    expect(appHtml).toContain('terminal-shell');
    expect(appHtml).toContain('차트 로딩 중...');
    expect(appHtml).toContain('시뮬레이터');
  });

  it('renders SimulatorPanel setup/hud views and EndingModal 4-strategy comparison dashboard', () => {
    const sampleSim: SimulateResponse = {
      currency: 'KRW',
      effective_start_date: '2008-09-02',
      effective_end_date: '2015-12-31',
      notice: null,
      allocations: [
        { symbol: '^GSPC', name: 'S&P 500', weight: 0.6 },
        { symbol: '^KS11', name: 'KOSPI', weight: 0.4 },
      ],
      selected: {
        summary: {
          strategy: 'dip_buy',
          strategy_label: '고점 대비 하락 분할매수',
          total_deposited: 98_000_000,
          final_equity: 172_450_000,
          final_cash: 4_120_000,
          net_profit: 74_450_000,
          total_return_pct: 75.97,
          cagr_pct: 8.02,
          max_drawdown_pct: -28.4,
          buy_count: 34,
          peak_date: '2015-07-20',
          peak_equity: 178_100_000,
          trough_date: '2009-03-09',
          trough_drawdown_pct: -28.4,
          win_vs_dca_pct: 5.5,
        },
        ending: {
          grade: 'A',
          title: '폭락장의 포식자',
          subtitle: '원금 대비 1.76배를 기록했습니다.',
          highlights: ['정기 적립식(DCA) 대비 +5.50%p 차이'],
        },
        timeline: [
          {
            date: '2008-09-02',
            equity: 10_000_000,
            deposited: 10_000_000,
            cash: 4_000_000,
            return_pct: 0,
            drawdown_pct: 0,
            holdings: [
              { symbol: '^GSPC', shares: 5, price: 1200, value: 3_600_000, cost_basis: 3_600_000, return_pct: 0 },
              { symbol: '^KS11', shares: 2, price: 1400, value: 2_400_000, cost_basis: 2_400_000, return_pct: 0 },
            ],
          },
        ],
        trades: [
          {
            date: '2008-09-02',
            symbol: '^GSPC',
            amount: 3_600_000,
            price: 1200,
            shares: 3000,
            reason: 'dip_-10%',
            reason_label: '고점 -10% 하락 분할매수',
          },
        ],
      },
      comparisons: [
        {
          rank: 1,
          summary: {
            strategy: 'dip_buy',
            strategy_label: '고점 대비 하락 분할매수',
            total_deposited: 98_000_000,
            final_equity: 172_450_000,
            final_cash: 4_120_000,
            net_profit: 74_450_000,
            total_return_pct: 75.97,
            cagr_pct: 8.02,
            max_drawdown_pct: -28.4,
            buy_count: 34,
            peak_date: '2015-07-20',
            peak_equity: 178_100_000,
            trough_date: '2009-03-09',
            trough_drawdown_pct: -28.4,
            win_vs_dca_pct: 5.5,
          },
          equity_curve: [
            { date: '2008-09-02', equity: 10_000_000, deposited: 10_000_000 },
            { date: '2015-12-31', equity: 172_450_000, deposited: 98_000_000 },
          ],
        },
        {
          rank: 2,
          summary: {
            strategy: 'dca',
            strategy_label: '정기 적립식 (DCA)',
            total_deposited: 98_000_000,
            final_equity: 167_060_000,
            final_cash: 0,
            net_profit: 69_060_000,
            total_return_pct: 70.47,
            cagr_pct: 7.55,
            max_drawdown_pct: -31.2,
            buy_count: 88,
            peak_date: '2015-07-20',
            peak_equity: 171_000_000,
            trough_date: '2009-03-09',
            trough_drawdown_pct: -31.2,
            win_vs_dca_pct: 0,
          },
          equity_curve: [
            { date: '2008-09-02', equity: 10_000_000, deposited: 10_000_000 },
            { date: '2015-12-31', equity: 167_060_000, deposited: 98_000_000 },
          ],
        },
      ],
    };

    const setupHtml = renderToStaticMarkup(
      <SimulatorPanel
        open={true}
        tab="setup"
        symbols={SAMPLE_SYMBOLS}
        activeSymbol="^GSPC"
        startDate="2008-09-01"
        endDate="2015-12-31"
        minDate="1928-01-03"
        maxDate="2026-11-20"
        loading={false}
        simulation={null}
        liveHud={null}
        onChangeTab={() => {}}
        onRunSimulation={() => {}}
        onSelectHoldingSymbol={() => {}}
        onOpenEnding={() => {}}
        onClearSimulation={() => {}}
        onClose={() => {}}
      />
    );
    expect(setupHtml).toContain('포트폴리오 종목 &amp; 비중');
    expect(setupHtml).toContain('시뮬레이션 리플레이 시작');
    expect(setupHtml).toContain('하락 분할매수');
    expect(setupHtml).toContain('이평선 가중 분할');
    expect(setupHtml).toContain('고급 운용 설정');
    expect(setupHtml).toContain('정기 리밸런싱');

    const liveHud = computeLiveHudSnapshot(sampleSim, '2008-09-02', '^GSPC', 1200);
    const hudHtml = renderToStaticMarkup(
      <SimulatorPanel
        open={true}
        tab="hud"
        symbols={SAMPLE_SYMBOLS}
        activeSymbol="^GSPC"
        startDate="2008-09-02"
        endDate="2015-12-31"
        minDate="1928-01-03"
        maxDate="2026-11-20"
        loading={false}
        simulation={sampleSim}
        liveHud={liveHud}
        onChangeTab={() => {}}
        onRunSimulation={() => {}}
        onSelectHoldingSymbol={() => {}}
        onOpenEnding={() => {}}
        onClearSimulation={() => {}}
        onClose={() => {}}
      />
    );
    expect(hudHtml).toContain('보유 종목');
    expect(hudHtml).toContain('고점 -10% 하락 분할매수');

    const endingHtml = renderToStaticMarkup(
      <EndingModal
        simulation={sampleSim}
        onReplayFromStart={() => {}}
        onEditStrategy={() => {}}
        onClose={() => {}}
      />
    );
    expect(endingHtml).toContain('폭락장의 포식자');
    expect(endingHtml).toContain('4종 전략 자산 성장 곡선 비교');
    expect(endingHtml).toContain('🏆 1위');
    expect(endingHtml).toContain('내 선택');

    // Phase 3: NewsTickerBar strictly hides future events & GameModePanel + 5-way EndingModal
    const events: MarketEvent[] = [
      {
        id: '2008-09-15-hist',
        date: '2008-09-15',
        title: '리먼 브라더스 파산 보호 신청',
        summary: '금융위기 본격화',
        impact: 'crash',
        market: 'GLOBAL',
        source_type: 'historical',
      },
      {
        id: '2020-03-09-hist',
        date: '2020-03-09',
        title: '코로나 패닉 서킷브레이커',
        summary: '미래 사건',
        impact: 'crash',
        market: 'GLOBAL',
        source_type: 'historical',
      },
    ];
    expect(filterPassedEvents(events, '2008-09-20')).toHaveLength(1);
    const tickerHtml = renderToStaticMarkup(
      <NewsTickerBar
        events={events}
        currentDateStr="2008-09-15"
        visible={true}
        onClose={() => {}}
      />
    );
    expect(tickerHtml).toContain('리먼 브라더스 파산 보호 신청');
    expect(tickerHtml).toContain('BREAKING');
    expect(tickerHtml).not.toContain('코로나 패닉 서킷브레이커');

    const lobbyHtml = renderToStaticMarkup(
      <GameModePanel
        open={true}
        loading={false}
        activeSymbol="^GSPC"
        activeSymbolName="S&P 500"
        startDate="2008-09-01"
        endDate="2015-12-31"
        currentDateStr="2008-09-02"
        livePrice={1200}
        game={null}
        onStartScenario={() => {}}
        onBuy={() => {}}
        onSell={() => {}}
        onFinishBattle={() => {}}
        onResetToLobby={() => {}}
        onClose={() => {}}
      />
    );
    expect(lobbyHtml).toContain('2008 리먼 쇼크 생존기');
    expect(lobbyHtml).toContain('VS 4 AI');

    let g = createManualGame(sampleSim);
    g = advanceManualGameDate(g, '2008-09-02', 1200);
    g = executeManualBuy(g, 0.5, 1220362200, '2008-09-02', 1200);
    const activeGameHtml = renderToStaticMarkup(
      <GameModePanel
        open={true}
        loading={false}
        activeSymbol="^GSPC"
        activeSymbolName="S&P 500"
        startDate="2008-09-02"
        endDate="2015-12-31"
        currentDateStr="2008-09-02"
        livePrice={1200}
        game={g}
        onStartScenario={() => {}}
        onBuy={() => {}}
        onSell={() => {}}
        onFinishBattle={() => {}}
        onResetToLobby={() => {}}
        onClose={() => {}}
      />
    );
    expect(activeGameHtml).toContain('매수 50%');
    expect(activeGameHtml).toContain('실시간 VS AI 순위표');

    const battle = finalizePlayerBattle(g, '2015-12-31', 2100);
    const battleEndingHtml = renderToStaticMarkup(
      <EndingModal
        simulation={sampleSim}
        playerBattle={battle}
        onReplayFromStart={() => {}}
        onEditStrategy={() => {}}
        onClose={() => {}}
      />
    );
    expect(battleEndingHtml).toContain('나의 수동 매매 (Player)');
    expect(battleEndingHtml).toContain('5자 통합 대결 성적표');
  });
});
