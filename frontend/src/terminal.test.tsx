import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App, createRequestGuard, epochToDateStr, resolveDefaultStartDate } from './App';
import { MainReplayChart, toCandlestickPoint, toLinePoint } from './components/MainReplayChart';
import {
  OverviewMinimap,
  computeSpoilerMaskPct,
  parseMinimapClickTime,
} from './components/OverviewMinimap';
import { PlaybackBar } from './components/PlaybackBar';
import { TopBar, formatClock, sourceLabel } from './components/TopBar';
import { UploadModal } from './components/UploadModal';
import type { DailyBar, OverviewResponse, SymbolInfo } from './api/client';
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
});

describe('Trading terminal components SSR markup', () => {
  it('renders TopBar with preset symbols, formatted clock, price change, and source badge', () => {
    const html = renderToStaticMarkup(
      <TopBar
        symbols={SAMPLE_SYMBOLS}
        activeSymbol="^GSPC"
        timezone="America/New_York"
        currentBar={SAMPLE_BAR}
        referenceClose={4700.0}
        chartMode="candlestick"
        onSelectSymbol={() => {}}
        onChangeChartMode={() => {}}
        onOpenUpload={() => {}}
      />
    );
    expect(html).toContain('S&amp;P 500');
    expect(html).toContain('KOSPI');
    expect(html).toContain('2024-01-02 09:30 ET');
    expect(html).toContain('4,750.50 (+1.07%)');
    expect(html).toContain('price-display up');
    expect(html).toContain('실제 1h · Dukascopy');
    expect(html).toContain('캔들');
  });

  it('renders PlaybackBar with transport controls, speed presets, and date inputs', () => {
    const html = renderToStaticMarkup(
      <PlaybackBar
        status="paused"
        speedHoursPerSec={6}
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
    expect(html).toContain('▶ 재생');
    expect(html).toContain('6h/s ★');
    expect(html).toContain('1주/s');
    expect(html).toContain('1달/s');
    expect(html).toContain('2008-09-01');
    expect(html).toContain('클릭 즉시재생');
  });

  it('renders MainReplayChart overlay pill, OverviewMinimap, UploadModal, and App shell', () => {
    const chartHtml = renderToStaticMarkup(
      <MainReplayChart symbolName="S&P 500" chartMode="candlestick" loading={true} />
    );
    expect(chartHtml).toContain('main-chart-stage');
    expect(chartHtml).toContain('S&amp;P 500');
    expect(chartHtml).toContain('1H 리플레이 (미래 숨김)');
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
  });
});
