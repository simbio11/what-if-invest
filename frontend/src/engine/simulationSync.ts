import type { SeriesMarker, UTCTimestamp } from 'lightweight-charts';
import type {
  CurrencyType,
  HoldingSnapshot,
  SimulateResponse,
  StrategyParams,
  TimelinePoint,
  TradeRecord,
} from '../api/client';
import type { ReplayBar, Timeframe } from './types';

export const DEFAULT_STRATEGY_PARAMS: StrategyParams = {
  dip_tiers: [
    { drop_pct: 5, buy_ratio: 0.25 },
    { drop_pct: 10, buy_ratio: 0.35 },
    { drop_pct: 20, buy_ratio: 0.5 },
    { drop_pct: 30, buy_ratio: 1.0 },
  ],
  dip_cooldown_days: 5,
  dip_lookback_days: null,
  dip_base_buy_ratio: 0.0,
  ma_window: 120,
  ma_above_mult: 0.5,
  ma_below_mult: 2.0,
  ma_deep_drop_pct: 10.0,
  ma_deep_cash_deploy_ratio: 0.0,
};

export interface LiveHudSnapshot {
  started: boolean;
  asOfDate: string | null;
  equity: number;
  deposited: number;
  cash: number;
  netProfit: number;
  returnPct: number;
  currentDrawdownPct: number;
  maxDrawdownToDatePct: number;
  holdings: HoldingSnapshot[];
  visibleTrades: TradeRecord[];
}

export function formatMoney(value: number, currency: CurrencyType, compact = false): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (currency === 'KRW') {
    if (compact) {
      if (abs >= 1e8) return `${sign}₩${(abs / 1e8).toFixed(2)}억`;
      if (abs >= 1e4) return `${sign}₩${Math.round(abs / 1e4).toLocaleString('ko-KR')}만`;
    }
    return `${sign}₩${Math.round(abs).toLocaleString('ko-KR')}`;
  }
  if (compact) {
    if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  }
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  })}`;
}

export function formatSignedPct(val: number): string {
  const sign = val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export function tradeReasonColor(reason: string): string {
  if (reason === 'take_profit') return '#22c55e';
  if (reason === 'stop_loss' || reason === 'rebalance_sell') return '#f43f5e';
  if (reason === 'rebalance_buy') return '#06b6d4';
  if (reason.startsWith('dip_')) return '#f59e0b';
  if (reason === 'ma_below' || reason === 'ma_deep') return '#a855f7';
  if (reason === 'ma_above') return '#38bdf8';
  if (reason === 'lump_sum') return '#f97316';
  return '#10b981';
}

export function tradeReasonShort(reason: string): string {
  if (reason === 'take_profit') return '익절';
  if (reason === 'stop_loss') return '손절';
  if (reason === 'rebalance_sell') return '리밸↓';
  if (reason === 'rebalance_buy') return '리밸↑';
  if (reason === 'dip_base') return '기본';
  if (reason.startsWith('dip_-')) return reason.slice('dip_'.length);
  if (reason === 'ma_deep') return '과매도';
  if (reason === 'ma_below') return 'MA↓';
  if (reason === 'ma_above') return 'MA↑';
  if (reason === 'lump_sum') return '올인';
  if (reason === 'initial') return '시드';
  return '적립';
}

function barEpochToLocalDate(epochSec: number, timezone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(epochSec * 1000));
}

function isoDateToMondayKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

/**
 * Binary searches for the latest timeline index with `point.date <= currentDateStr`.
 * Returns -1 when currentDateStr is null or precedes the simulation start date.
 */
export function findTimelineIndexAtDate(
  timeline: TimelinePoint[],
  currentDateStr: string | null
): number {
  if (!currentDateStr || timeline.length === 0) return -1;
  if (currentDateStr < timeline[0].date) return -1;
  let lo = 0;
  let hi = timeline.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].date <= currentDateStr) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/**
 * Computes live HUD portfolio metrics strictly up to `currentDateStr` (no future leakage),
 * dynamically substituting the active chart symbol's intraday forming price when available.
 */
export function computeLiveHudSnapshot(
  sim: SimulateResponse,
  currentDateStr: string | null,
  activeSymbol: string,
  liveClose: number | null
): LiveHudSnapshot {
  const timeline = sim.selected.timeline;
  const idx = findTimelineIndexAtDate(timeline, currentDateStr);
  if (idx < 0 || !currentDateStr) {
    return {
      started: false,
      asOfDate: currentDateStr,
      equity: 0,
      deposited: 0,
      cash: 0,
      netProfit: 0,
      returnPct: 0,
      currentDrawdownPct: 0,
      maxDrawdownToDatePct: 0,
      holdings: [],
      visibleTrades: [],
    };
  }

  const pt = timeline[idx];
  let maxDdToDate = 0;
  let peakEquityToDate = 0;
  for (let i = 0; i <= idx; i += 1) {
    if (timeline[i].drawdown_pct < maxDdToDate) {
      maxDdToDate = timeline[i].drawdown_pct;
    }
    if (timeline[i].equity > peakEquityToDate) {
      peakEquityToDate = timeline[i].equity;
    }
  }

  let holdingsVal = 0;
  const holdings: HoldingSnapshot[] = pt.holdings.map((h) => {
    if (h.symbol === activeSymbol && liveClose !== null && liveClose > 0 && h.shares > 0) {
      const val = h.shares * liveClose;
      holdingsVal += val;
      const retPct = h.cost_basis > 0 ? ((val - h.cost_basis) / h.cost_basis) * 100 : 0;
      return {
        ...h,
        price: liveClose,
        value: val,
        return_pct: retPct,
      };
    }
    holdingsVal += h.value;
    return h;
  });

  const equity = holdingsVal + pt.cash;
  const netProfit = equity - pt.deposited;
  const returnPct = pt.deposited > 0 ? (netProfit / pt.deposited) * 100 : 0;
  const peakNow = Math.max(peakEquityToDate, equity);
  const currentDrawdownPct = peakNow > 0 ? ((equity - peakNow) / peakNow) * 100 : 0;
  const maxDrawdownToDatePct = Math.min(maxDdToDate, currentDrawdownPct);

  const visibleTrades = sim.selected.trades.filter((t) => t.date <= currentDateStr);

  return {
    started: true,
    asOfDate: pt.date,
    equity,
    deposited: pt.deposited,
    cash: pt.cash,
    netProfit,
    returnPct,
    currentDrawdownPct,
    maxDrawdownToDatePct,
    holdings,
    visibleTrades,
  };
}

/**
 * Converts executed trades for `activeSymbol` on or before `currentDateStr` into
 * strictly ascending Lightweight Charts v5 markers aligned with the active timeframe's bars.
 */
export function buildVisibleChartMarkers(
  trades: TradeRecord[],
  activeSymbol: string,
  currentDateStr: string | null,
  visibleBars: ReplayBar[],
  timezone: string,
  timeframe: Timeframe
): SeriesMarker<UTCTimestamp>[] {
  if (!currentDateStr || visibleBars.length === 0 || trades.length === 0) {
    return [];
  }

  const eligible = trades.filter((t) => t.symbol === activeSymbol && t.date <= currentDateStr);
  if (eligible.length === 0) return [];

  // Map bucket key (YYYY-MM-DD or week Monday YYYY-MM-DD) -> latest matching bar timestamp
  const bucketToBarTime = new Map<string, number>();
  for (const bar of visibleBars) {
    const dStr = barEpochToLocalDate(bar.time, timezone);
    const key = timeframe === '1W' ? isoDateToMondayKey(dStr) : dStr;
    bucketToBarTime.set(key, bar.time);
  }

  // Group trades mapped to the same bar timestamp so markers never collide
  const grouped = new Map<number, TradeRecord[]>();
  for (const trade of eligible) {
    const key = timeframe === '1W' ? isoDateToMondayKey(trade.date) : trade.date;
    const barTime = bucketToBarTime.get(key);
    if (barTime === undefined) continue;
    const list = grouped.get(barTime);
    if (list) {
      list.push(trade);
    } else {
      grouped.set(barTime, [trade]);
    }
  }

  const sortedTimes = Array.from(grouped.keys()).sort((a, b) => a - b);
  return sortedTimes.map((time) => {
    const list = grouped.get(time)!;
    const last = list[list.length - 1];
    const isSell = last.side === 'sell';
    const label =
      list.length > 1 ? `${isSell ? '체결' : '매수'}×${list.length}` : tradeReasonShort(last.reason);
    return {
      time: time as UTCTimestamp,
      position: isSell ? 'aboveBar' : 'belowBar',
      shape: isSell ? 'arrowDown' : 'arrowUp',
      color: tradeReasonColor(last.reason),
      text: label,
    };
  });
}
