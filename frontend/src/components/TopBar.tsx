import React, { useState } from 'react';
import type { SymbolInfo } from '../api/client';
import { TIMEFRAME_OPTIONS } from '../engine/timeframe';
import type { DataSourceTag, ReplayBar, Timeframe } from '../engine/types';

interface TopBarProps {
  symbols: SymbolInfo[];
  activeSymbol: string;
  timezone: string;
  currentBar: ReplayBar | null;
  liveTimeSec: number | null;
  isPlaying: boolean;
  referenceClose: number | null;
  timeframe: Timeframe;
  chartMode: 'candlestick' | 'line';
  simulatorOpen?: boolean;
  hasSimulation?: boolean;
  gameOpen?: boolean;
  hasGame?: boolean;
  newsOpen?: boolean;
  onSelectSymbol: (symbol: string) => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onChangeChartMode: (mode: 'candlestick' | 'line') => void;
  onOpenUpload: () => void;
  onToggleSimulator?: () => void;
  onOpenEnding?: () => void;
  onToggleGame?: () => void;
  onToggleNews?: () => void;
}

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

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
  const tzLabel =
    timezone === 'Asia/Seoul' ? 'KST' : timezone === 'America/New_York' ? 'ET' : timezone;
  return `${parts} ${tzLabel}`;
}

export function formatClockWithWeekday(epochSec: number, timezone: string): string {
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
  const [datePart, timePart] = parts.split(' ');
  const [y, m, d] = datePart.split('-').map(Number);
  const dow = WEEKDAYS_KO[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const tzLabel =
    timezone === 'Asia/Seoul' ? 'KST' : timezone === 'America/New_York' ? 'ET' : timezone;
  return `${datePart} (${dow}) ${timePart} ${tzLabel}`;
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
  liveTimeSec,
  isPlaying,
  referenceClose,
  timeframe,
  chartMode,
  simulatorOpen = false,
  hasSimulation = false,
  gameOpen = false,
  hasGame = false,
  newsOpen = true,
  onSelectSymbol,
  onChangeTimeframe,
  onChangeChartMode,
  onOpenUpload,
  onToggleSimulator,
  onOpenEnding,
  onToggleGame,
  onToggleNews,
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
  const displayTime = liveTimeSec ?? currentBar?.time ?? null;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-mark" title="What-If Invest Time-Machine">
          <span className="brand-dot" />
          <span>WHAT-IF</span>
        </div>

        <div className="segmented-group" role="tablist" aria-label="지수 프리셋">
          {symbols.slice(0, 6).map((s) => (
            <button
              key={s.symbol}
              type="button"
              role="tab"
              aria-selected={s.symbol === activeSymbol}
              className={`symbol-btn ${s.symbol === activeSymbol ? 'active' : ''}`}
              onClick={() => onSelectSymbol(s.symbol)}
            >
              {s.name}
            </button>
          ))}
        </div>

        <form className="ticker-form" onSubmit={handleSubmit}>
          <span className="ticker-search-icon" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.2" y2="16.2" />
            </svg>
          </span>
          <input
            className="ticker-input"
            placeholder="티커 (AAPL, 005930.KS)"
            value={tickerInput}
            onChange={(e) => setTickerInput(e.target.value)}
          />
          <button type="submit" className="btn sm">
            이동
          </button>
        </form>
      </div>

      <div className="topbar-center">
        <div className={`telemetry-cluster ${isPlaying ? 'live' : ''}`}>
          {displayTime !== null && currentBar ? (
            <>
              <span className="clock-display">
                <span className={`live-pulse-dot ${isPlaying ? 'active' : ''}`} />
                {formatClockWithWeekday(displayTime, timezone)}
              </span>
              <span className="telemetry-divider" />
              <span className={`price-display ${pct !== null && pct < 0 ? 'down' : 'up'}`}>
                <span>
                  {price?.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
                {pct !== null && (
                  <span className="pct-pill">
                    ({pct >= 0 ? '+' : ''}
                    {pct.toFixed(2)}%)
                  </span>
                )}
              </span>
            </>
          ) : (
            <span className="clock-display">차트 로딩 중...</span>
          )}
        </div>
      </div>

      <div className="topbar-right">
        <div className="segmented-group" role="group" aria-label="봉 단위 선택">
          {TIMEFRAME_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`seg-btn ${timeframe === opt.value ? 'active' : ''}`}
              onClick={() => onChangeTimeframe(opt.value)}
              title={opt.label}
            >
              {opt.short}
            </button>
          ))}
        </div>

        {badge && (
          <span className={`source-badge ${badge.cls}`}>
            <span className="source-dot" />
            {badge.text}
          </span>
        )}

        <div className="segmented-group" aria-label="차트 형태">
          <button
            type="button"
            className={`seg-btn ${chartMode === 'candlestick' ? 'active' : ''}`}
            onClick={() => onChangeChartMode('candlestick')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="8" y1="4" x2="8" y2="20" />
              <rect x="6" y="8" width="4" height="7" fill="currentColor" />
              <line x1="16" y1="5" x2="16" y2="19" />
              <rect x="14" y="10" width="4" height="6" />
            </svg>
            캔들
          </button>
          <button
            type="button"
            className={`seg-btn ${chartMode === 'line' ? 'active' : ''}`}
            onClick={() => onChangeChartMode('line')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polyline points="3 16 9 10 13 13 21 5" />
            </svg>
            라인
          </button>
        </div>

        <button type="button" className="btn" onClick={onOpenUpload} title="로컬 CSV/Parquet 업로드">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          CSV
        </button>

        {onToggleNews && (
          <button
            type="button"
            className={`btn sm ${newsOpen ? 'active' : ''}`}
            onClick={onToggleNews}
            title="역사적 시장 뉴스 티커 켜기/끄기"
          >
            📰 뉴스
          </button>
        )}

        {(hasSimulation || hasGame) && onOpenEnding && (
          <button
            type="button"
            className="btn sm sim-ending-btn"
            onClick={onOpenEnding}
            title="시뮬레이션 결말 및 전략 비교 보기"
          >
            🏆 결말
          </button>
        )}

        {onToggleGame && (
          <button
            type="button"
            className={`btn sm ${gameOpen ? 'primary' : ''}`}
            onClick={onToggleGame}
            title="블라인드 수동 매매 vs AI 4종 대결 모드"
          >
            🎮 대결
          </button>
        )}

        {onToggleSimulator && (
          <button
            type="button"
            className={`btn sm ${simulatorOpen ? 'primary' : ''}`}
            onClick={onToggleSimulator}
            title="포트폴리오 & 투자 전략 시뮬레이터 패널 열기/닫기"
          >
            시뮬레이터
          </button>
        )}
      </div>
    </header>
  );
};
