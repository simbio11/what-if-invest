import React from 'react';
import type { ReplayStatus } from '../engine/types';

interface PlaybackBarProps {
  status: ReplayStatus;
  speedHoursPerSec: number;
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
  return (
    <div className="playback-bar">
      <div className="playback-group">
        <button type="button" className="btn primary" onClick={onTogglePlay}>
          {status === 'playing' ? '⏸ 일시정지' : status === 'buffering' ? '⏳ 로딩' : '▶ 재생'}
        </button>
        <button type="button" className="btn" onClick={onStepBack} title="1봉 뒤로 (←)">
          ◀
        </button>
        <button type="button" className="btn" onClick={onStepForward} title="1봉 앞으로 (→)">
          ▶
        </button>
        <button type="button" className="btn" onClick={onReset} title="시작 시점으로">
          ↺
        </button>
      </div>

      <div className="playback-group">
        {SPEED_PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            className={`btn ${Math.abs(speedHoursPerSec - p.value) < 0.01 ? 'active' : ''}`}
            onClick={() => onChangeSpeed(p.value)}
          >
            {p.label}
          </button>
        ))}
        <input
          type="range"
          min={1}
          max={180}
          step={1}
          value={speedHoursPerSec}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
          style={{ width: 84 }}
        />
      </div>

      <div className="playback-group">
        <label>
          시작{' '}
          <input
            type="date"
            className="date-input"
            value={startDate}
            min={minDate}
            max={endDate || maxDate}
            onChange={(e) => onApplyRange(e.target.value, endDate)}
          />
        </label>
        <span>~</span>
        <label>
          종료{' '}
          <input
            type="date"
            className="date-input"
            value={endDate}
            min={startDate || minDate}
            max={maxDate}
            onChange={(e) => onApplyRange(startDate, e.target.value)}
          />
        </label>
        <button
          type="button"
          className={`btn ${autoPlayOnClick ? 'active' : ''}`}
          onClick={onToggleAutoPlay}
          title="전체 차트에서 날짜 클릭 시 즉시 재생"
        >
          클릭 즉시재생
        </button>
      </div>
    </div>
  );
};
