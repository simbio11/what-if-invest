import React, { useEffect, useRef, useState } from 'react';
import {
  AreaSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from 'lightweight-charts';
import type { DailyBar } from '../api/client';

interface OverviewMinimapProps {
  bars: DailyBar[];
  minDate: string;
  maxDate: string;
  currentDateStr: string | null;
  forceSpoilerHide?: boolean;
  onSelectDate: (dateStr: string) => void;
}

export function parseMinimapClickTime(time: unknown): string | null {
  if (typeof time === 'string') {
    return time;
  }
  if (
    time &&
    typeof time === 'object' &&
    'year' in time &&
    'month' in time &&
    'day' in time &&
    typeof (time as { year: unknown }).year === 'number' &&
    typeof (time as { month: unknown }).month === 'number' &&
    typeof (time as { day: unknown }).day === 'number'
  ) {
    const bd = time as { year: number; month: number; day: number };
    return `${bd.year}-${String(bd.month).padStart(2, '0')}-${String(bd.day).padStart(2, '0')}`;
  }
  return null;
}

export function computeSpoilerMaskPct(
  bars: DailyBar[],
  currentDateStr: string | null,
  spoilerHide: boolean
): number {
  if (!spoilerHide || !currentDateStr || bars.length <= 1) {
    return 0;
  }
  const idx = bars.findIndex((b) => b.time >= currentDateStr);
  if (idx < 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, ((bars.length - 1 - idx) / (bars.length - 1)) * 100));
}

export const OverviewMinimap: React.FC<OverviewMinimapProps> = ({
  bars,
  minDate,
  maxDate,
  currentDateStr,
  forceSpoilerHide = false,
  onSelectDate,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const onSelectRef = useRef(onSelectDate);
  onSelectRef.current = onSelectDate;

  const [collapsed, setCollapsed] = useState(false);
  const [spoilerHide, setSpoilerHide] = useState(false);

  useEffect(() => {
    if (collapsed) return;
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0d121c' },
        textColor: '#7c8ba1',
        fontFamily: "'JetBrains Mono', 'Consolas', monospace",
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      rightPriceScale: { visible: false },
      timeScale: { borderColor: 'rgba(148, 163, 184, 0.12)', minBarSpacing: 0.005 },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: '#38bdf8',
      topColor: 'rgba(56, 189, 248, 0.30)',
      bottomColor: 'rgba(56, 189, 248, 0.01)',
      lineWidth: 1,
    });
    chartRef.current = chart;
    seriesRef.current = series;

    if (bars.length > 0) {
      series.setData(bars.map((b) => ({ time: b.time, value: b.close })));
      chart.timeScale().fitContent();
    }

    const handleClick = (param: MouseEventParams<Time>) => {
      const selected = parseMinimapClickTime(param.time);
      if (selected) {
        onSelectRef.current(selected);
      }
    };
    chart.subscribeClick(handleClick);

    const resizeObs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
        chart.timeScale().fitContent();
      }
    });
    resizeObs.observe(el);

    return () => {
      resizeObs.disconnect();
      chart.unsubscribeClick(handleClick);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [collapsed]);

  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) return;
    seriesRef.current.setData(bars.map((b) => ({ time: b.time, value: b.close })));
    if (bars.length > 0) {
      chartRef.current.timeScale().fitContent();
    }
  }, [bars]);

  const effectiveSpoilerHide = forceSpoilerHide || spoilerHide;
  const maskWidthPct = computeSpoilerMaskPct(bars, currentDateStr, effectiveSpoilerHide);

  return (
    <section className={`minimap-section ${collapsed ? 'collapsed' : ''}`}>
      <div className="minimap-header">
        <span className="minimap-title">
          <strong>전체 역사 타임라인 ({minDate || '—'} ~ {maxDate || '—'})</strong>
          <span>
            {forceSpoilerHide
              ? '· 🎮 블라인드 게임 모드 진행 중 (미래 차트 잠금)'
              : '· 원하는 날짜를 클릭하면 그 시점으로 즉시 이동합니다'}
          </span>
        </span>
        <div className="playback-group">
          <button
            type="button"
            className={`btn sm ${effectiveSpoilerHide ? 'active' : ''}`}
            disabled={forceSpoilerHide}
            onClick={() => setSpoilerHide((v) => !v)}
          >
            {forceSpoilerHide ? '🔒 블라인드 잠금' : '스포일러 방지'}
          </button>
          <button type="button" className="btn sm" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? '타임라인 펼치기 ▲' : '접기 ▼'}
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="minimap-canvas-wrap">
          <div ref={containerRef} className="chart-canvas" />
          {effectiveSpoilerHide && maskWidthPct > 0 && (
            <div className="spoiler-mask" style={{ width: `${maskWidthPct}%` }} />
          )}
        </div>
      )}
    </section>
  );
};
