import type { DailyBar, EventImpact, MarketEvent } from '../api/client';

/**
 * Generates a real-data-grounded daily market brief for a specific bar index
 * using strictly past/present OHLCV bars (zero future lookahead).
 */
export function synthesizeDailyPulseEvent(
  bars: DailyBar[],
  idx: number,
  symbolName: string,
  market: 'US' | 'KR'
): MarketEvent {
  const bar = bars[idx];
  const prev = idx > 0 ? bars[idx - 1] : null;
  const pct = prev && prev.close > 0 ? ((bar.close - prev.close) / prev.close) * 100 : 0;
  const intradayPct = bar.low > 0 ? ((bar.high - bar.low) / bar.low) * 100 : 0;

  // Consecutive up/down streak ending at idx
  let streak = 0;
  if (idx > 0) {
    const dir = pct >= 0 ? 1 : -1;
    for (let k = idx; k > 0 && streak < 15; k -= 1) {
      const diff = bars[k].close - bars[k - 1].close;
      if ((dir > 0 && diff > 0) || (dir < 0 && diff < 0)) streak += 1;
      else break;
    }
    streak *= dir;
  }

  // Rolling 52-week (252 trading days) high/low strictly up to idx
  const winStart = Math.max(0, idx - 251);
  let high52 = bar.high;
  let low52 = bar.low;
  for (let k = winStart; k <= idx; k += 1) {
    if (bars[k].high > high52) high52 = bars[k].high;
    if (bars[k].low < low52) low52 = bars[k].low;
  }
  const ddFrom52High = high52 > 0 ? ((bar.close - high52) / high52) * 100 : 0;
  const isNew52High = idx >= 20 && bar.high >= high52 - 1e-6 && pct > 0;
  const isNew52Low = idx >= 20 && bar.low <= low52 + 1e-6 && pct < 0;

  let impact: EventImpact = 'macro';
  let tag = '일일 마감';
  if (pct <= -3.0) {
    impact = 'crash';
    tag = '급락 경보';
  } else if (pct >= 3.0) {
    impact = 'bull';
    tag = '급등 랠리';
  } else if (isNew52High) {
    impact = 'bull';
    tag = '52주 신고가';
  } else if (isNew52Low) {
    impact = 'crisis';
    tag = '52주 신저가';
  } else if (pct <= -1.5) {
    impact = 'crisis';
    tag = '약세 마감';
  } else if (pct >= 1.5) {
    impact = 'bull';
    tag = '강세 마감';
  }

  const sign = pct >= 0 ? '+' : '';
  const closeTxt = bar.close.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const notes: string[] = [];
  if (streak >= 3) notes.push(`${streak}거래일 연속 상승`);
  else if (streak <= -3) notes.push(`${Math.abs(streak)}거래일 연속 하락`);
  if (isNew52High) notes.push('최근 1년 최고치 돌파');
  else if (isNew52Low) notes.push('최근 1년 최저치 이탈');
  else if (ddFrom52High <= -20) notes.push(`52주 고점 대비 ${ddFrom52High.toFixed(1)}% 약세장`);
  else if (ddFrom52High <= -10) notes.push(`52주 고점 대비 ${ddFrom52High.toFixed(1)}% 조정 구간`);
  if (intradayPct >= 2.5) notes.push(`장중 변동폭 ${intradayPct.toFixed(1)}%`);

  const title = `[${tag}] ${symbolName} ${sign}${pct.toFixed(2)}% (${closeTxt})`;
  const summary =
    notes.length > 0
      ? `${notes.join(' · ')} · 시가 ${bar.open.toFixed(2)} / 고가 ${bar.high.toFixed(2)} / 저가 ${bar.low.toFixed(2)}`
      : `시가 ${bar.open.toFixed(2)} · 고가 ${bar.high.toFixed(2)} · 저가 ${bar.low.toFixed(2)} · 변동폭 ${intradayPct.toFixed(1)}%`;

  return {
    id: `pulse-${bar.time}`,
    date: bar.time,
    title,
    summary,
    impact,
    market,
    source_type: 'daily_pulse',
  };
}

function findBarIndexAtOrBefore(bars: DailyBar[], dateStr: string): number {
  if (bars.length === 0 || dateStr < bars[0].time) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= dateStr) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/**
 * Resolves the active headline for `currentDateStr` so EVERY trading day displays
 * meaningful news: Priority 1) User's Stock Briefing report on that date,
 * 2) Major Historical Event on that date, 3) Real-data Daily Market Pulse for that trading day.
 */
export function resolveHeadlineForDate(
  events: MarketEvent[],
  overviewBars: DailyBar[],
  symbolName: string,
  market: 'US' | 'KR',
  currentDateStr: string | null
): {
  headline: MarketEvent | null;
  exactBriefingsToday: MarketEvent[];
  recentDailyFeed: MarketEvent[];
  passedBriefings: MarketEvent[];
  passedHistorical: MarketEvent[];
} {
  if (!currentDateStr) {
    return {
      headline: null,
      exactBriefingsToday: [],
      recentDailyFeed: [],
      passedBriefings: [],
      passedHistorical: [],
    };
  }

  const passedAll = events.filter((e) => e.date <= currentDateStr);
  const passedBriefings = passedAll.filter((e) => e.source_type === 'briefing');
  const passedHistorical = passedAll.filter((e) => e.source_type !== 'briefing');

  const exactBriefingsToday = passedBriefings.filter((e) => e.date === currentDateStr);
  const exactHistoricalToday = passedHistorical.filter((e) => e.date === currentDateStr);

  const barIdx = findBarIndexAtOrBefore(overviewBars, currentDateStr);
  const todayPulse =
    barIdx >= 0 ? synthesizeDailyPulseEvent(overviewBars, barIdx, symbolName, market) : null;

  // Headline selection: exact briefing > exact historical > today's live daily market pulse > latest event
  let headline: MarketEvent | null = null;
  if (exactBriefingsToday.length > 0) {
    headline = exactBriefingsToday[exactBriefingsToday.length - 1];
  } else if (exactHistoricalToday.length > 0) {
    headline = exactHistoricalToday[exactHistoricalToday.length - 1];
  } else if (todayPulse) {
    headline = todayPulse;
  } else if (passedAll.length > 0) {
    headline = passedAll[passedAll.length - 1];
  }

  // Build recent 25-day combined feed (1+ item per trading day strictly <= currentDateStr)
  const feed: MarketEvent[] = [];
  const byDateCurated = new Map<string, MarketEvent[]>();
  for (const ev of passedAll) {
    const arr = byDateCurated.get(ev.date);
    if (arr) arr.push(ev);
    else byDateCurated.set(ev.date, [ev]);
  }

  if (barIdx >= 0) {
    const startIdx = Math.max(0, barIdx - 24);
    for (let i = barIdx; i >= startIdx; i -= 1) {
      const d = overviewBars[i].time;
      const curated = byDateCurated.get(d);
      if (curated && curated.length > 0) {
        for (let k = curated.length - 1; k >= 0; k -= 1) {
          feed.push(curated[k]);
        }
      } else {
        feed.push(synthesizeDailyPulseEvent(overviewBars, i, symbolName, market));
      }
    }
  } else {
    feed.push(...passedAll.slice(-25).reverse());
  }

  return {
    headline,
    exactBriefingsToday,
    recentDailyFeed: feed,
    passedBriefings,
    passedHistorical,
  };
}
