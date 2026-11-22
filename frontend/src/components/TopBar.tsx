import React, { useState } from 'react';
import type { SymbolInfo } from '../api/client';
import type { DataSourceTag, ReplayBar } from '../engine/types';

interface TopBarProps {
  symbols: SymbolInfo[];
  activeSymbol: string;
  timezone: string;
  currentBar: ReplayBar | null;
  referenceClose: number | null;
  chartMode: 'candlestick' | 'line';
  onSelectSymbol: (symbol: string) => void;
  onChangeChartMode: (mode: 'candlestick' | 'line') => void;
  onOpenUpload: () => void;
}

export function formatClock(epochSec: number, timezone: string): string {
  const dt = new Date(epochSec * 1000);
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(dt);
  const tzLabel = timezone === 'Asia/Seoul' ? 'KST' : timezone === 'America/New_York' ? 'ET' : timezone;
  return `${parts} ${tzLabel}`;
}

export function sourceLabel(source: DataSourceTag): { text: string; cls: string } {
  switch (source) {
    case 'local':
      return { text: '로컬 1h', cls: 'local' };
    case 'local_interpolated':
      return { text: '로컬 일봉 보간', cls: 'local' };
    case 'dukascopy':
      return { text: '실제 1h · Dukascopy', cls: 'real' };
    case 'yahoo_1h':
      return { text: '실제 1h · Yahoo', cls: 'real' };
    default:
      return { text: '일봉 보간 (OHLC)', cls: 'interp' };
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  symbols,
  activeSymbol,
  timezone,
  currentBar,
  referenceClose,
  chartMode,
  onSelectSymbol,
  onChangeChartMode,
  onOpenUpload,
}) => {
  const [tickerInput, setTickerInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tickerInput.trim().toUpperCase();
    if (!cleaned) return;
    onSelectSymbol(cleaned);
    setTickerInput('');
  };

  const price = currentBar?.close ?? null;
  const pct =
    price !== null && referenceClose && referenceClose > 0
      ? ((price - referenceClose) / referenceClose) * 100
      : null;
  const badge = currentBar ? sourceLabel(currentBar.source) : null;

  return (
    <header className="topbar">
      <div className="topbar-left">
        {symbols.slice(0, 6).map((s) => (
          <button
            key={s.symbol}
            type="button"
            className={`symbol-btn ${s.symbol === activeSymbol ? 'active' : ''}`}
            onClick={() => onSelectSymbol(s.symbol)}
          >
            {s.name}
          </button>
        ))}
        <form className="ticker-form" onSubmit={handleSubmit}>
          <input
            className="ticker-input"
            placeholder="티커 (AAPL, 005930.KS)"
            value={tickerInput}
            onChange={(e) => setTickerInput(e.target.value)}
          />
          <button type="submit" className="btn">이동</button>
        </form>
      </div>

      <div className="topbar-center">
        {currentBar ? (
          <>
            <span className="clock-display">{formatClock(currentBar.time, timezone)}</span>
            <span className={`price-display ${pct !== null && pct < 0 ? 'down' : 'up'}`}>
              {price?.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {pct !== null && ` (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`}
            </span>
          </>
        ) : (
          <span className="clock-display">차트 로딩 중...</span>
        )}
      </div>

      <div className="topbar-right">
        {badge && <span className={`source-badge ${badge.cls}`}>{badge.text}</span>}
        <button
          type="button"
          className={`btn ${chartMode === 'candlestick' ? 'active' : ''}`}
          onClick={() => onChangeChartMode(chartMode === 'candlestick' ? 'line' : 'candlestick')}
        >
          {chartMode === 'candlestick' ? '캔들' : '라인'}
        </button>
        <button type="button" className="btn" onClick={onOpenUpload}>
          CSV/Parquet
        </button>
      </div>
    </header>
  );
};
