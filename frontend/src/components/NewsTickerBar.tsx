import React, { useState } from 'react';
import {
  apiClient,
  type BriefingDetailResponse,
  type DailyBar,
  type EventImpact,
  type MarketEvent,
} from '../api/client';
import { resolveHeadlineForDate } from '../engine/dailyNewsEngine';

export interface NewsTickerBarProps {
  events: MarketEvent[];
  overviewBars?: DailyBar[];
  symbolName?: string;
  market?: 'US' | 'KR';
  currentDateStr: string | null;
  visible: boolean;
  onClose: () => void;
}

const IMPACT_META: Record<EventImpact, { label: string; cls: string }> = {
  crash: { label: '급락', cls: 'crash' },
  crisis: { label: '위기', cls: 'crisis' },
  macro: { label: '시황', cls: 'macro' },
  bull: { label: '강세', cls: 'bull' },
};

export function filterPassedEvents(
  events: MarketEvent[],
  currentDateStr: string | null
): MarketEvent[] {
  if (!currentDateStr || events.length === 0) return [];
  return events.filter((e) => e.date <= currentDateStr);
}

export const NewsTickerBar: React.FC<NewsTickerBarProps> = ({
  events,
  overviewBars = [],
  symbolName = '시장',
  market = 'US',
  currentDateStr,
  visible,
  onClose,
}) => {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [feedTab, setFeedTab] = useState<'daily' | 'briefings' | 'historical'>('daily');
  const [activeBriefing, setActiveBriefing] = useState<BriefingDetailResponse | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);

  if (!visible) return null;

  const { headline, recentDailyFeed, passedBriefings, passedHistorical } = resolveHeadlineForDate(
    events,
    overviewBars,
    symbolName,
    market,
    currentDateStr
  );

  const isBriefing = headline?.source_type === 'briefing';
  const isHistorical = headline?.source_type !== 'daily_pulse' && headline?.source_type !== 'briefing';
  const isBreaking =
    headline !== null &&
    (headline.impact === 'crash' || isBriefing || (isHistorical && headline.date === currentDateStr));
  const impact = headline ? IMPACT_META[headline.impact] : null;

  const handleOpenBriefing = async (ev: MarketEvent) => {
    if (!ev.id) return;
    setBriefingLoading(true);
    try {
      const detail = await apiClient.fetchBriefingDetail(ev.id);
      setActiveBriefing(detail);
    } catch {
      setActiveBriefing({
        id: ev.id,
        date: ev.date,
        title: ev.title,
        summary: ev.summary,
        impact: ev.impact,
        market: ev.market,
        obsidian_uri: ev.obsidian_uri,
        rel_path: ev.rel_path,
        excerpt: ev.summary,
      });
    } finally {
      setBriefingLoading(false);
    }
  };

  const tabItems =
    feedTab === 'daily'
      ? recentDailyFeed
      : feedTab === 'briefings'
        ? passedBriefings.slice(-40).reverse()
        : passedHistorical.slice(-30).reverse();

  return (
    <div
      className={`news-ticker-bar ${isBreaking ? 'breaking' : ''} ${isBriefing ? 'briefing-mode' : ''}`}
      role="region"
      aria-label="역사적 시장 뉴스 티커"
    >
      <div className="news-ticker-left">
        <span className={`news-live-tag ${isBriefing ? 'briefing' : isBreaking ? 'flash' : ''}`}>
          {isBriefing ? '📋 내 브리핑' : isHistorical ? 'BREAKING' : 'DAILY PULSE'}
        </span>
        {headline && impact ? (
          <div className="news-headline-wrap">
            <span className={`news-impact-pill ${impact.cls}`}>{impact.label}</span>
            <span className="news-date">{headline.date}</span>
            <strong className="news-title">{headline.title}</strong>
            <span className="news-summary">— {headline.summary}</span>
          </div>
        ) : (
          <span className="news-placeholder">
            재생을 시작하면 매일 일일 시황과 내 주식 브리핑·역사 속보가 도착합니다. (미래 뉴스 숨김)
          </span>
        )}
      </div>

      <div className="news-ticker-right">
        {headline && isBriefing && headline.id && (
          <button
            type="button"
            className="btn sm news-report-btn"
            onClick={() => handleOpenBriefing(headline)}
            disabled={briefingLoading}
          >
            📄 보고서 보기
          </button>
        )}
        {headline && isBriefing && headline.obsidian_uri && (
          <a
            href={headline.obsidian_uri}
            className="btn sm news-obsidian-link"
            title={`Obsidian에서 열기 (${headline.rel_path ?? ''})`}
          >
            Obsidian ↗
          </a>
        )}
        <button
          type="button"
          className={`btn sm ${historyOpen ? 'primary' : ''}`}
          onClick={() => setHistoryOpen((v) => !v)}
        >
          일일 뉴스 ({recentDailyFeed.length} · 브리핑 {passedBriefings.length})
        </button>
        <button type="button" className="btn sm icon-only" onClick={onClose} title="뉴스 티커 숨기기">
          ✕
        </button>
      </div>

      {historyOpen && (
        <div className="news-history-popover">
          <div className="news-history-head">
            <strong>📰 {currentDateStr ?? '—'} 기준 뉴스 피드 (미래 숨김)</strong>
            <button type="button" className="btn sm icon-only" onClick={() => setHistoryOpen(false)}>
              ✕
            </button>
          </div>
          <div className="news-tab-row">
            <button
              type="button"
              className={`sim-chip ${feedTab === 'daily' ? 'active' : ''}`}
              onClick={() => setFeedTab('daily')}
            >
              일일 시황 ({recentDailyFeed.length})
            </button>
            <button
              type="button"
              className={`sim-chip ${feedTab === 'briefings' ? 'active' : ''}`}
              onClick={() => setFeedTab('briefings')}
            >
              📋 내 주식 브리핑 ({passedBriefings.length})
            </button>
            <button
              type="button"
              className={`sim-chip ${feedTab === 'historical' ? 'active' : ''}`}
              onClick={() => setFeedTab('historical')}
            >
              🔥 역사 사건 ({passedHistorical.length})
            </button>
          </div>
          <div className="news-history-list">
            {tabItems.length === 0 ? (
              <div className="news-history-empty">
                {feedTab === 'briefings'
                  ? '현재 날짜 이전의 주식 브리핑 보고서가 없습니다. (2026-09-01 ~ 2026-11-20 구간에서 활성화됩니다)'
                  : '아직 통과한 사건이 없습니다.'}
              </div>
            ) : (
              tabItems.map((ev, idx) => {
                const meta = IMPACT_META[ev.impact];
                const evIsBriefing = ev.source_type === 'briefing';
                return (
                  <div
                    key={`${ev.date}-${ev.title}-${idx}`}
                    className={`news-history-item ${evIsBriefing ? 'briefing-item' : ''}`}
                  >
                    <div className="news-history-top">
                      <span className={`news-impact-pill ${meta.cls}`}>{meta.label}</span>
                      <span className="news-date">{ev.date}</span>
                      <strong>{ev.title}</strong>
                    </div>
                    <p>{ev.summary}</p>
                    {evIsBriefing && (
                      <div className="news-briefing-links">
                        {ev.id && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => handleOpenBriefing(ev)}
                          >
                            📄 보고서 요약 읽기
                          </button>
                        )}
                        {ev.obsidian_uri && (
                          <a href={ev.obsidian_uri} className="btn sm news-obsidian-link">
                            Obsidian 원문 열기 ↗
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {activeBriefing && (
        <div
          className="modal-backdrop"
          onClick={() => setActiveBriefing(null)}
          role="dialog"
          aria-modal="true"
          aria-label="주식 브리핑 보고서 보기"
        >
          <div className="briefing-modal" onClick={(e) => e.stopPropagation()}>
            <div className="briefing-modal-head">
              <div>
                <span className="ending-period-pill">
                  {activeBriefing.date} · {activeBriefing.rel_path ?? '내 주식 브리핑'}
                </span>
                <h3>{activeBriefing.title}</h3>
              </div>
              <div className="sim-head-actions">
                {activeBriefing.obsidian_uri && (
                  <a href={activeBriefing.obsidian_uri} className="btn sm primary">
                    Obsidian 원문 열기 ↗
                  </a>
                )}
                <button
                  type="button"
                  className="btn sm icon-only"
                  onClick={() => setActiveBriefing(null)}
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="briefing-quote-box">
              <strong>오늘의 한 줄 요약</strong>
              <p>{activeBriefing.summary}</p>
            </div>
            <pre className="briefing-excerpt">{activeBriefing.excerpt}</pre>
          </div>
        </div>
      )}
    </div>
  );
};
