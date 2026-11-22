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

export interface MainReplayChartHandle {
  setBars: (bars: ReplayBar[]) => void;
  updateBar: (bar: ReplayBar) => void;
}

interface MainReplayChartProps {
  symbolName: string;
  chartMode: 'candlestick' | 'line';
  loading: boolean;
}

type ActiveSeries =
  | { mode: 'candlestick'; api: ISeriesApi<'Candlestick'> }
  | { mode: 'line'; api: ISeriesApi<'Line'> };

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

export const MainReplayChart = React.forwardRef<MainReplayChartHandle, MainReplayChartProps>(
  ({ symbolName, chartMode, loading }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<ActiveSeries | null>(null);
    const barsRef = useRef<ReplayBar[]>([]);
    const autoFollowRef = useRef(true);
    const [autoFollow, setAutoFollow] = useState(true);

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const chart = createChart(el, {
        layout: {
          background: { type: ColorType.Solid, color: '#0b0e14' },
          textColor: '#9aa4b6',
        },
        grid: {
          vertLines: { color: '#171c28' },
          horzLines: { color: '#171c28' },
        },
        crosshair: { mode: CrosshairMode.Normal },
        rightPriceScale: { borderColor: '#242c3d' },
        timeScale: {
          borderColor: '#242c3d',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 8,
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
          chart.applyOptions({ width: rect.width, height: rect.height });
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
                upColor: '#26a69a',
                downColor: '#ef5350',
                borderVisible: false,
                wickUpColor: '#26a69a',
                wickDownColor: '#ef5350',
              }),
            }
          : {
              mode: 'line',
              api: chart.addSeries(LineSeries, {
                color: '#3b82f6',
                lineWidth: 2,
              }),
            };
      seriesRef.current = nextSeries;
      if (barsRef.current.length > 0) {
        applySeriesData(nextSeries, barsRef.current);
        if (autoFollowRef.current) {
          chart.timeScale().scrollToRealTime();
        }
      }
    }, [chartMode]);

    useImperativeHandle(ref, () => ({
      setBars(bars: ReplayBar[]) {
        barsRef.current = bars.slice();
        if (!seriesRef.current || !chartRef.current) return;
        applySeriesData(seriesRef.current, bars);
        if (autoFollowRef.current) {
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
    }));

    const handleReturnLive = () => {
      autoFollowRef.current = true;
      setAutoFollow(true);
      chartRef.current?.timeScale().scrollToRealTime();
    };

    return (
      <section className="main-chart-stage">
        <div className="chart-overlay-pill">
          <strong>{symbolName}</strong> · 1H 리플레이 (미래 숨김)
          {loading ? ' · 불러오는 중...' : ''}
        </div>
        <div ref={containerRef} className="chart-canvas" />
        {!autoFollow && (
          <button type="button" className="btn primary return-live-btn" onClick={handleReturnLive}>
            현재 시점으로 복귀 →
          </button>
        )}
      </section>
    );
  }
);
