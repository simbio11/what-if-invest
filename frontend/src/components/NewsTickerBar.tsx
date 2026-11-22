import React, { useState } from 'react';
import type { EventImpact, MarketEvent } from '../api/client';

export interface NewsTickerBarProps {
  events: MarketEvent[];
  currentDateStr: string | null;
  visible: boolean;
  onClose: () => void;
}

const IMPACT_META: Record<EventImpact, { label: string; cls: string }> = {
  crash: { label: '폭락', cls: 'crash' },
  crisis: { label: '위기', cls: 'crisis' },
  macro: { label: '거시', cls: 'macro' },
  bull: { label: '호재', cls: 'bull' },
};

export function filterPassedEvents(
  events: MarketEvent[],
  currentDateStr: string | null
): MarketEvent[] {
  if (!currentDateStr || events.length === 0) return [];
  return events.filter((e) => e.date <= currentDateStr);
}

function daysBetweenIso(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 9999;
  return Math.round((tb - ta) / 86_400_000);
}

export const NewsTickerBar: React.FC<NewsTickerBarProps> = ({
  events,
  currentDateStr,
  visible,
  onClose,
}) => {
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!visible) return null;

  const passed = filterPassedEvents(events, currentDateStr);
  const latest = passed.length > 0 ? passed[passed.length - 1] : null;
  const isBreaking =
    latest !== null &&
    currentDateStr !== null &&
    daysBetweenIso(latest.date, currentDateStr) <= 14;
  const impact = latest ? IMPACT_META[latest.impact] : null;

  return (
    <div className={`news-ticker-bar ${isBreaking ? 'breaking' : ''}`} role="region" aria-label="역사적 시장 뉴스 티커">
      <div className="news-ticker-left">
        <span className={`news-live-tag ${isBreaking ? 'flash' : ''}`}>
          {isBreaking ? 'BREAKING' : 'HISTORY'}
        </span>
        {latest && impact ? (
          <div className="news-headline-wrap">
            <span className={`news-impact-pill ${impact.cls}`}>{impact.label}</span>
            <span className="news-date">{latest.date}</span>
            <strong className="news-title">{latest.title}</strong>
            <span className="news-summary">— {latest.summary}</span>
          </div>
        ) : (
          <span className="news-placeholder">
            재생을 시작하면 해당 시점의 역사적 경제·증시 속보가 실시간으로 도착합니다. (미래 뉴스 숨김)
          </span>
        )}
      </div>

      <div className="news-ticker-right">
        <button
          type="button"
          className={`btn sm ${historyOpen ? 'primary' : ''}`}
          onClick={() => setHistoryOpen((v) => !v)}
        >
          속보 기록 ({passed.length})
        </button>
        <button type="button" className="btn sm icon-only" onClick={onClose} title="뉴스 티커 숨기기">
          ✕
        </button>
      </div>

      {historyOpen && (
        <div className="news-history-popover">
          <div className="news-history-head">
            <strong>현재 시점({currentDateStr ?? '—'})까지 통과한 주요 사건</strong>
            <button type="button" className="btn sm icon-only" onClick={() => setHistoryOpen(false)}>
              ✕
            </button>
          </div>
          <div className="news-history-list">
            {passed.length === 0 ? (
              <div className="news-history-empty">아직 통과한 역사적 사건이 없습니다.</div>
            ) : (
              passed
                .slice(-20)
                .reverse()
                .map((ev) => {
                  const meta = IMPACT_META[ev.impact];
                  return (
                    <div key={`${ev.date}-${ev.title}`} className="news-history-item">
                      <div className="news-history-top">
                        <span className={`news-impact-pill ${meta.cls}`}>{meta.label}</span>
                        <span className="news-date">{ev.date}</span>
                        <strong>{ev.title}</strong>
                      </div>
                      <p>{ev.summary}</p>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
