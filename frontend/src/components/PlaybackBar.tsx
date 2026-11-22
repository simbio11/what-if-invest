import React from 'react';
import type { ReplayStatus } from '../engine/types';

interface PlaybackBarProps {
  status: ReplayStatus;
  speedHoursPerSec: number;
  progressRatio: number;
  startDate: string;
  endDate: string;
  minDate: string;
  maxDate: string;
  autoPlayOnClick: boolean;
  onTogglePlay: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onReset: () => void;
  onChangeSpeed: (speed: number) => void;
  onApplyRange: (start: string, end: string) => void;
  onToggleAutoPlay: () => void;
}

const SPEED_PRESETS = [
  { label: '1h/s', value: 1 },
  { label: '3h/s', value: 3 },
  { label: '6h/s ★', value: 6 },
  { label: '12h/s', value: 12 },
  { label: '1주/s', value: 30 },
  { label: '1달/s', value: 120 },
];

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  status,
  speedHoursPerSec,
  progressRatio,
  startDate,
  endDate,
  minDate,
  maxDate,
  autoPlayOnClick,
  onTogglePlay,
  onStepBack,
  onStepForward,
  onReset,
  onChangeSpeed,
  onApplyRange,
  onToggleAutoPlay,
}) => {
  const isPlaying = status === 'playing';
  const progressPct = Math.max(0, Math.min(100, progressRatio * 100));

  return (
    <div className="playback-bar">
      <div className="playback-progress-track" aria-hidden="true">
        <div className="playback-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="playback-group">
        <button
          type="button"
          className={`btn primary transport-play-btn ${isPlaying ? 'playing' : ''}`}
          onClick={onTogglePlay}
          title="재생 / 일시정지 (Space)"
        >
          {isPlaying ? (
            <>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
              일시정지
            </>
          ) : status === 'buffering' ? (
            '로딩 중...'
          ) : (
            <>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
              재생
            </>
          )}
        </button>

        <div className="segmented-group">
          <button
            type="button"
            className="seg-btn"
            onClick={onStepBack}
            title="1봉 뒤로 (←)"
            aria-label="1봉 뒤로"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            type="button"
            className="seg-btn"
            onClick={onStepForward}
            title="1봉 앞으로 (→)"
            aria-label="1봉 앞으로"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
          <button
            type="button"
            className="seg-btn"
            onClick={onReset}
            title="시작 시점으로 리셋"
            aria-label="시작 시점으로 리셋"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <polyline points="3 3 3 8 8 8" />
            </svg>
          </button>
        </div>
      </div>

      <div className="playback-group">
        <div className="segmented-group" aria-label="재생 속도 프리셋">
          {SPEED_PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              className={`seg-btn ${Math.abs(speedHoursPerSec - p.value) < 0.01 ? 'active' : ''}`}
              onClick={() => onChangeSpeed(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="speed-slider-wrap">
          <input
            type="range"
            className="speed-slider"
            min={0.5}
            max={180}
            step={0.5}
            value={speedHoursPerSec}
            onChange={(e) => onChangeSpeed(Number(e.target.value))}
            aria-label="재생 배속 슬라이더"
          />
          <span className="speed-readout">{speedHoursPerSec}h/s</span>
        </div>
      </div>

      <div className="playback-group">
        <div className="date-range-group">
          <label className="date-field">
            <span>시작</span>
            <input
              type="date"
              className="date-input"
              value={startDate}
              min={minDate}
              max={endDate || maxDate}
              onChange={(e) => onApplyRange(e.target.value, endDate)}
            />
          </label>
          <span style={{ color: 'var(--text-muted)' }}>→</span>
          <label className="date-field">
            <span>종료</span>
            <input
              type="date"
              className="date-input"
              value={endDate}
              min={startDate || minDate}
              max={maxDate}
              onChange={(e) => onApplyRange(startDate, e.target.value)}
            />
          </label>
        </div>

        <button
          type="button"
          className={`btn sm ${autoPlayOnClick ? 'active' : ''}`}
          onClick={onToggleAutoPlay}
          title="전체 차트에서 날짜 클릭 시 즉시 재생"
        >
          클릭 즉시재생
        </button>
      </div>
    </div>
  );
};
