import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type SeriesMarker,
  type SeriesType,
  type UTCTimestamp,
} from 'lightweight-charts';
import { timeframeLabel } from '../engine/timeframe';
import type { ReplayBar, Timeframe } from '../engine/types';
import { formatClockWithWeekday } from './TopBar';

export interface SetBarsOptions {
  /** Number of latest bars to zoom onto when initializing a replay view; omit to keep current zoom. */
  focusRecentCount?: number;
}

export interface MainReplayChartHandle {
  setBars: (bars: ReplayBar[], options?: SetBarsOptions) => void;
  updateBar: (bar: ReplayBar) => void;
  setMarkers: (markers: SeriesMarker<UTCTimestamp>[]) => void;
  getBars: () => ReplayBar[];
  fitAllHistory: () => void;
  zoomToReplay: () => void;
}

interface MainReplayChartProps {
  symbolName: string;
  minDate: string;
  timezone: string;
  timeframe: Timeframe;
  currentBar: ReplayBar | null;
  liveTimeSec: number | null;
  isPlaying: boolean;
  chartMode: 'candlestick' | 'line';
  loading: boolean;
}

type ActiveSeries =
  | { mode: 'candlestick'; api: ISeriesApi<'Candlestick'> }
  | { mode: 'line'; api: ISeriesApi<'Line'> };

const DEFAULT_FOCUS_BARS = 96;

export function toCandlestickPoint(bar: ReplayBar): CandlestickData<UTCTimestamp> {
  return {
    time: bar.time as UTCTimestamp,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  };
}

export function toLinePoint(bar: ReplayBar): LineData<UTCTimestamp> {
  return {
    time: bar.time as UTCTimestamp,
    value: bar.close,
  };
}

function applySeriesData(series: ActiveSeries, bars: ReplayBar[]): void {
  if (series.mode === 'candlestick') {
    series.api.setData(bars.map(toCandlestickPoint));
  } else {
    series.api.setData(bars.map(toLinePoint));
  }
}

function updateSeriesBar(series: ActiveSeries, bar: ReplayBar): void {
  if (series.mode === 'candlestick') {
    series.api.update(toCandlestickPoint(bar));
  } else {
    series.api.update(toLinePoint(bar));
  }
}

function computeMinBarSpacing(containerWidth: number, totalBars: number): number {
  if (containerWidth <= 0 || totalBars <= 0) return 0.01;
  return Math.min(0.5, Math.max(0.005, (containerWidth * 0.92) / (totalBars + 20)));
}

function formatNum(val: number): string {
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const MainReplayChart = React.forwardRef<MainReplayChartHandle, MainReplayChartProps>(
  (
    {
      symbolName,
      minDate,
      timezone,
      timeframe,
      currentBar,
      liveTimeSec,
      isPlaying,
      chartMode,
      loading,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ActiveSeries | null>(null);
    const markersPluginRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null);
    const markersRef = useRef<SeriesMarker<UTCTimestamp>[]>([]);
    const barsRef = useRef<ReplayBar[]>([]);
    const widthRef = useRef<number>(1200);
    const autoFollowRef = useRef(true);
    const [autoFollow, setAutoFollow] = useState(true);

    const applyDynamicZoomLimits = (chart: IChartApi, totalBars: number) => {
      chart.timeScale().applyOptions({
        minBarSpacing: computeMinBarSpacing(widthRef.current, totalBars),
      });
    };

    const focusRecentWindow = (chart: IChartApi, totalBars: number, count: number) => {
      if (totalBars === 0) return;
      const from = Math.max(0, totalBars - count);
      const to = totalBars + 8;
      chart.timeScale().setVisibleLogicalRange({ from, to });
    };

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      widthRef.current = el.clientWidth || 1200;

      const chart = createChart(el, {
        layout: {
          background: { type: ColorType.Solid, color: '#06090f' },
          textColor: '#8d9cb3',
          fontFamily: "'JetBrains Mono', 'Consolas', monospace",
        },
        grid: {
          vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
          horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: { color: 'rgba(148, 163, 184, 0.35)', width: 1, style: 2 },
          horzLine: { color: 'rgba(148, 163, 184, 0.35)', width: 1, style: 2 },
        },
        rightPriceScale: {
          borderColor: 'rgba(148, 163, 184, 0.14)',
        },
        timeScale: {
          borderColor: 'rgba(148, 163, 184, 0.14)',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 8,
          minBarSpacing: 0.005,
        },
      });
      chartRef.current = chart;

      const onLogicalRange = () => {
        const scrollPos = chart.timeScale().scrollPosition();
        if (scrollPos < -3 && autoFollowRef.current) {
          autoFollowRef.current = false;
          setAutoFollow(false);
        }
      };
      chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRange);

      const resizeObs = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (rect && rect.width > 0 && rect.height > 0) {
          widthRef.current = rect.width;
          chart.applyOptions({ width: rect.width, height: rect.height });
          applyDynamicZoomLimits(chart, barsRef.current.length);
        }
      });
      resizeObs.observe(el);

      return () => {
        resizeObs.disconnect();
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onLogicalRange);
        markersPluginRef.current = null;
        chart.remove();
        chartRef.current = null;
        seriesRef.current = null;
      };
    }, []);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (seriesRef.current) {
        markersPluginRef.current?.detach();
        markersPluginRef.current = null;
        chart.removeSeries(seriesRef.current.api as ISeriesApi<SeriesType>);
      }
      const nextSeries: ActiveSeries =
        chartMode === 'candlestick'
          ? {
              mode: 'candlestick',
              api: chart.addSeries(CandlestickSeries, {
                upColor: '#10b981',
                downColor: '#f43f5e',
                borderVisible: false,
                wickUpColor: '#10b981',
                wickDownColor: '#f43f5e',
              }),
            }
          : {
              mode: 'line',
              api: chart.addSeries(LineSeries, {
                color: '#38bdf8',
                lineWidth: 2,
              }),
            };
      seriesRef.current = nextSeries;
      markersPluginRef.current = createSeriesMarkers<UTCTimestamp>(
        nextSeries.api as ISeriesApi<SeriesType, UTCTimestamp>,
        markersRef.current
      );
      if (barsRef.current.length > 0) {
        applySeriesData(nextSeries, barsRef.current);
        applyDynamicZoomLimits(chart, barsRef.current.length);
        if (autoFollowRef.current) {
          chart.timeScale().scrollToRealTime();
        }
      }
    }, [chartMode]);

    // Update time axis timeVisible nicely: hide HH:MM on 1D/1W, show HH:MM on 1H/4H
    useEffect(() => {
      chartRef.current?.timeScale().applyOptions({
        timeVisible: timeframe === '1H' || timeframe === '4H',
      });
    }, [timeframe]);

    const handleFitAllHistory = () => {
      const chart = chartRef.current;
      if (!chart || barsRef.current.length === 0) return;
      autoFollowRef.current = false;
      setAutoFollow(false);
      applyDynamicZoomLimits(chart, barsRef.current.length);
      chart.timeScale().fitContent();
    };

    const handleZoomToReplay = () => {
      const chart = chartRef.current;
      if (!chart || barsRef.current.length === 0) return;
      autoFollowRef.current = true;
      setAutoFollow(true);
      focusRecentWindow(chart, barsRef.current.length, DEFAULT_FOCUS_BARS);
    };

    const handleReturnLive = () => {
      autoFollowRef.current = true;
      setAutoFollow(true);
      chartRef.current?.timeScale().scrollToRealTime();
    };

    useImperativeHandle(ref, () => ({
      setBars(bars: ReplayBar[], options?: SetBarsOptions) {
        barsRef.current = bars.slice();
        if (!seriesRef.current || !chartRef.current) return;
        applySeriesData(seriesRef.current, bars);
        applyDynamicZoomLimits(chartRef.current, bars.length);
        if (options?.focusRecentCount) {
          autoFollowRef.current = true;
          setAutoFollow(true);
          focusRecentWindow(chartRef.current, bars.length, options.focusRecentCount);
        } else if (autoFollowRef.current) {
          chartRef.current.timeScale().scrollToRealTime();
        }
      },
      updateBar(bar: ReplayBar) {
        if (!seriesRef.current || !chartRef.current) return;
        const arr = barsRef.current;
        if (arr.length > 0 && arr[arr.length - 1].time === bar.time) {
          arr[arr.length - 1] = bar;
        } else {
          arr.push(bar);
        }
        updateSeriesBar(seriesRef.current, bar);
        if (autoFollowRef.current) {
          chartRef.current.timeScale().scrollToRealTime();
        }
      },
      setMarkers(markers: SeriesMarker<UTCTimestamp>[]) {
        markersRef.current = markers;
        markersPluginRef.current?.setMarkers(markers);
      },
      getBars() {
        return barsRef.current;
      },
      fitAllHistory: handleFitAllHistory,
      zoomToReplay: handleZoomToReplay,
    }));

    const isUp = currentBar ? currentBar.close >= currentBar.open : true;
    const hudTime = liveTimeSec ?? currentBar?.time ?? null;

    return (
      <section className="main-chart-stage">
        <div className="chart-overlay-pill">
          <div className="chart-hud-top">
            <span className="chart-hud-title">{symbolName}</span>
            <span className="chart-hud-tag">{timeframeLabel(timeframe)}</span>
            <span className="chart-hud-subtag">미래 숨김</span>
            {minDate && <span className="chart-hud-meta">({minDate}~ 줌아웃 가능)</span>}
            {loading && <span className="chart-hud-tag">불러오는 중...</span>}
          </div>

          {hudTime !== null && (
            <div className={`chart-hud-clock ${isPlaying ? 'live' : ''}`}>
              <span className={`live-pulse-dot ${isPlaying ? 'active' : ''}`} />
              <span>{formatClockWithWeekday(hudTime, timezone)}</span>
              {isPlaying && <span className="live-status-label">PLAYING</span>}
            </div>
          )}

          {currentBar && (
            <div className="chart-hud-ohlc">
              <span>
                O <strong className={isUp ? 'up' : 'down'}>{formatNum(currentBar.open)}</strong>
              </span>
              <span>
                H <strong className={isUp ? 'up' : 'down'}>{formatNum(currentBar.high)}</strong>
              </span>
              <span>
                L <strong className={isUp ? 'up' : 'down'}>{formatNum(currentBar.low)}</strong>
              </span>
              <span>
                C <strong className={isUp ? 'up' : 'down'}>{formatNum(currentBar.close)}</strong>
              </span>
            </div>
          )}
        </div>

        <div ref={containerRef} className="chart-canvas" />

        <div className="chart-floating-actions">
          <button
            type="button"
            className="btn sm"
            onClick={handleFitAllHistory}
            title="가장 옛날부터 현재 재생 시점까지 한눈에 보기"
          >
            전체 과거 보기
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={handleZoomToReplay}
            title="현재 리플레이 구간 확대"
          >
            현재 구간 확대
          </button>
          {!autoFollow && (
            <button type="button" className="btn sm primary" onClick={handleReturnLive}>
              현재 시점으로 복귀 →
            </button>
          )}
        </div>
      </section>
    );
  }
);
