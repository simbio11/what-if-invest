import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type SeriesType,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { ReplayBar } from '../engine/types';

export interface SetBarsOptions {
  /** Number of latest bars to zoom onto when initializing a replay view; omit to keep current zoom. */
  focusRecentCount?: number;
}

export interface MainReplayChartHandle {
  setBars: (bars: ReplayBar[], options?: SetBarsOptions) => void;
  updateBar: (bar: ReplayBar) => void;
  fitAllHistory: () => void;
  zoomToReplay: () => void;
}

interface MainReplayChartProps {
  symbolName: string;
  minDate: string;
  currentBar: ReplayBar | null;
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
  // Allow zooming all the way out to view 100% of loaded history (e.g., 1927~present) in one viewport
  return Math.min(0.5, Math.max(0.005, (containerWidth * 0.92) / (totalBars + 20)));
}

function formatNum(val: number): string {
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const MainReplayChart = React.forwardRef<MainReplayChartHandle, MainReplayChartProps>(
  ({ symbolName, minDate, currentBar, chartMode, loading }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ActiveSeries | null>(null);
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
        chart.remove();
        chartRef.current = null;
        seriesRef.current = null;
      };
    }, []);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (seriesRef.current) {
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
      if (barsRef.current.length > 0) {
        applySeriesData(nextSeries, barsRef.current);
        applyDynamicZoomLimits(chart, barsRef.current.length);
        if (autoFollowRef.current) {
          chart.timeScale().scrollToRealTime();
        }
      }
    }, [chartMode]);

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
      fitAllHistory: handleFitAllHistory,
      zoomToReplay: handleZoomToReplay,
    }));

    const isUp = currentBar ? currentBar.close >= currentBar.open : true;

    return (
      <section className="main-chart-stage">
        <div className="chart-overlay-pill">
          <div className="chart-hud-top">
            <span className="chart-hud-title">{symbolName}</span>
            <span className="chart-hud-tag">1H 리플레이 (미래 숨김)</span>
            {minDate && <span className="chart-hud-ohlc">과거 전체 ({minDate}~) 줌아웃 가능</span>}
            {loading && <span className="chart-hud-tag">불러오는 중...</span>}
          </div>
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
            title="현재 리플레이 1시간봉 확대"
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
