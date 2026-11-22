import type { SeriesMarker, UTCTimestamp } from 'lightweight-charts';
import type {
  CurrencyType,
  EndingCard,
  EndingGrade,
  EquityCurvePoint,
  FrequencyType,
  SimulateResponse,
  StrategyType,
} from '../api/client';
import type { ReplayBar, Timeframe } from './types';

export interface GameScenario {
  id: string;
  emoji: string;
  name: string;
  desc: string;
  symbol: string;
  startDate: string;
  endDate: string;
  currency: CurrencyType;
  initialCapital: number;
  recurringAmount: number;
  frequency: FrequencyType;
}

export const GAME_SCENARIOS: GameScenario[] = [
  {
    id: 'lehman-2008',
    emoji: '🔥',
    name: '2008 리먼 쇼크 생존기',
    desc: 'S&P 500 · 대폭락과 V자 반등 속 매수 타이밍 승부',
    symbol: '^GSPC',
    startDate: '2008-08-01',
    endDate: '2012-12-31',
    currency: 'KRW',
    initialCapital: 10_000_000,
    recurringAmount: 1_000_000,
    frequency: 'monthly',
  },
  {
    id: 'covid-2020',
    emoji: '🦠',
    name: '2020 코로나 패닉 & 유동성 장세',
    desc: 'NASDAQ 100 · 한 달 -30% 급락 후 역대급 반등과 2022 하락',
    symbol: '^NDX',
    startDate: '2020-01-02',
    endDate: '2022-12-31',
    currency: 'KRW',
    initialCapital: 10_000_000,
    recurringAmount: 1_000_000,
    frequency: 'monthly',
  },
  {
    id: 'dotcom-2000',
    emoji: '💥',
    name: '2000 닷컴 버블 붕괴',
    desc: 'NASDAQ 종합 · 고점 대비 -78% 폭락장에서 살아남기',
    symbol: '^IXIC',
    startDate: '1999-10-01',
    endDate: '2004-12-31',
    currency: 'KRW',
    initialCapital: 10_000_000,
    recurringAmount: 1_000_000,
    frequency: 'monthly',
  },
  {
    id: 'imf-1997',
    emoji: '🇰🇷',
    name: '1997 IMF 외환위기 챌린지',
    desc: 'KOSPI · 외환위기 대폭락과 초고속 반등 국면',
    symbol: '^KS11',
    startDate: '1997-07-01',
    endDate: '2001-12-31',
    currency: 'KRW',
    initialCapital: 10_000_000,
    recurringAmount: 1_000_000,
    frequency: 'monthly',
  },
];

export interface DepositEntry {
  date: string;
  amount: number;
}

export interface ManualTrade {
  id: number;
  side: 'buy' | 'sell';
  date: string;
  timeSec: number;
  price: number;
  shares: number;
  amount: number;
  realizedPnl: number;
}

export interface ManualGameState {
  symbol: string;
  symbolName: string;
  currency: CurrencyType;
  startDate: string;
  endDate: string;
  cash: number;
  shares: number;
  avgCost: number;
  realizedPnl: number;
  totalDeposited: number;
  depositSchedule: DepositEntry[];
  nextDepositIdx: number;
  lastDepositNotice: DepositEntry | null;
  peakEquity: number;
  peakDate: string;
  maxDrawdownPct: number;
  troughDate: string;
  trades: ManualTrade[];
  equityHistory: EquityCurvePoint[];
  aiBenchmark: SimulateResponse;
}

export interface LiveLeaderboardRow {
  id: 'player' | StrategyType;
  label: string;
  isPlayer: boolean;
  rank: number;
  equity: number;
  deposited: number;
  returnPct: number;
}

export interface PlayerBattleResult {
  rank: number;
  totalCompetitors: number;
  finalEquity: number;
  finalCash: number;
  totalDeposited: number;
  netProfit: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  realizedPnl: number;
  buyCount: number;
  sellCount: number;
  winVsDcaPct: number;
  ending: EndingCard;
  equityCurve: EquityCurvePoint[];
}

export function extractDepositSchedule(aiBenchmark: SimulateResponse): DepositEntry[] {
  const tl = aiBenchmark.selected.timeline;
  if (tl.length === 0) return [];
  const schedule: DepositEntry[] = [];
  let prev = 0;
  for (const pt of tl) {
    const delta = pt.deposited - prev;
    if (delta > 0.01) {
      schedule.push({ date: pt.date, amount: Number(delta.toFixed(2)) });
      prev = pt.deposited;
    }
  }
  return schedule;
}

export function createManualGame(aiBenchmark: SimulateResponse): ManualGameState {
  const primary = aiBenchmark.allocations[0];
  const schedule = extractDepositSchedule(aiBenchmark);
  return {
    symbol: primary.symbol,
    symbolName: primary.name,
    currency: aiBenchmark.currency,
    startDate: aiBenchmark.effective_start_date,
    endDate: aiBenchmark.effective_end_date,
    cash: 0,
    shares: 0,
    avgCost: 0,
    realizedPnl: 0,
    totalDeposited: 0,
    depositSchedule: schedule,
    nextDepositIdx: 0,
    lastDepositNotice: null,
    peakEquity: 0,
    peakDate: aiBenchmark.effective_start_date,
    maxDrawdownPct: 0,
    troughDate: aiBenchmark.effective_start_date,
    trades: [],
    equityHistory: [],
    aiBenchmark,
  };
}

export function advanceManualGameDate(
  state: ManualGameState,
  currentDateStr: string | null,
  livePrice: number | null
): ManualGameState {
  if (!currentDateStr || currentDateStr < state.startDate) {
    return state;
  }

  let cash = state.cash;
  let totalDeposited = state.totalDeposited;
  let nextIdx = state.nextDepositIdx;
  let lastNotice = state.lastDepositNotice;

  while (nextIdx < state.depositSchedule.length && state.depositSchedule[nextIdx].date <= currentDateStr) {
    const entry = state.depositSchedule[nextIdx];
    cash += entry.amount;
    totalDeposited += entry.amount;
    lastNotice = entry;
    nextIdx += 1;
  }

  const px = livePrice && livePrice > 0 ? livePrice : state.avgCost;
  const equity = state.shares * px + cash;

  let peakEquity = state.peakEquity;
  let peakDate = state.peakDate;
  if (equity > peakEquity) {
    peakEquity = equity;
    peakDate = currentDateStr;
  }
  const ddPct = peakEquity > 1e-6 ? ((equity - peakEquity) / peakEquity) * 100 : 0;
  let maxDrawdownPct = state.maxDrawdownPct;
  let troughDate = state.troughDate;
  if (ddPct < maxDrawdownPct) {
    maxDrawdownPct = ddPct;
    troughDate = currentDateStr;
  }

  const nextHistory = state.equityHistory.slice();
  const point: EquityCurvePoint = {
    date: currentDateStr,
    equity: Number(equity.toFixed(2)),
    deposited: Number(totalDeposited.toFixed(2)),
  };
  if (nextHistory.length > 0 && nextHistory[nextHistory.length - 1].date === currentDateStr) {
    nextHistory[nextHistory.length - 1] = point;
  } else if (nextHistory.length === 0 || nextHistory[nextHistory.length - 1].date < currentDateStr) {
    nextHistory.push(point);
  }

  return {
    ...state,
    cash,
    totalDeposited,
    nextDepositIdx: nextIdx,
    lastDepositNotice: lastNotice,
    peakEquity,
    peakDate,
    maxDrawdownPct,
    troughDate,
    equityHistory: nextHistory,
  };
}

export function executeManualBuy(
  state: ManualGameState,
  ratio: number,
  timeSec: number,
  dateStr: string,
  price: number
): ManualGameState {
  if (price <= 0 || state.cash <= 1e-6 || ratio <= 0) return state;
  const spend = ratio >= 0.999 ? state.cash : state.cash * ratio;
  if (spend <= 1e-6) return state;

  const qty = spend / price;
  const nextShares = state.shares + qty;
  const nextAvgCost = (state.shares * state.avgCost + spend) / nextShares;
  const nextCash = Math.max(0, state.cash - spend);

  const trade: ManualTrade = {
    id: state.trades.length + 1,
    side: 'buy',
    date: dateStr,
    timeSec,
    price,
    shares: qty,
    amount: spend,
    realizedPnl: 0,
  };

  return {
    ...state,
    cash: nextCash,
    shares: nextShares,
    avgCost: nextAvgCost,
    trades: [...state.trades, trade],
  };
}

export function executeManualSell(
  state: ManualGameState,
  ratio: number,
  timeSec: number,
  dateStr: string,
  price: number
): ManualGameState {
  if (price <= 0 || state.shares <= 1e-9 || ratio <= 0) return state;
  const qty = ratio >= 0.999 ? state.shares : state.shares * ratio;
  if (qty <= 1e-9) return state;

  const proceeds = qty * price;
  const realized = (price - state.avgCost) * qty;
  const nextShares = Math.max(0, state.shares - qty);
  const nextAvgCost = nextShares <= 1e-9 ? 0 : state.avgCost;

  const trade: ManualTrade = {
    id: state.trades.length + 1,
    side: 'sell',
    date: dateStr,
    timeSec,
    price,
    shares: qty,
    amount: proceeds,
    realizedPnl: realized,
  };

  return {
    ...state,
    cash: state.cash + proceeds,
    shares: nextShares,
    avgCost: nextAvgCost,
    realizedPnl: state.realizedPnl + realized,
    trades: [...state.trades, trade],
  };
}

function findLatestCurvePoint(curve: EquityCurvePoint[], dateStr: string): EquityCurvePoint | null {
  if (curve.length === 0 || dateStr < curve[0].date) return null;
  let lo = 0;
  let hi = curve.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (curve[mid].date <= dateStr) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return curve[best];
}

export function computeLiveBattleLeaderboard(
  state: ManualGameState,
  currentDateStr: string | null,
  livePrice: number | null
): LiveLeaderboardRow[] {
  const px = livePrice && livePrice > 0 ? livePrice : state.avgCost;
  const playerEquity = state.shares * px + state.cash;
  const playerRet =
    state.totalDeposited > 0 ? ((playerEquity - state.totalDeposited) / state.totalDeposited) * 100 : 0;

  const rows: Array<Omit<LiveLeaderboardRow, 'rank'>> = [
    {
      id: 'player',
      label: '🎮 나 (수동 매매)',
      isPlayer: true,
      equity: playerEquity,
      deposited: state.totalDeposited,
      returnPct: playerRet,
    },
  ];

  const refDate = currentDateStr ?? state.startDate;
  for (const comp of state.aiBenchmark.comparisons) {
    const pt = findLatestCurvePoint(comp.equity_curve, refDate);
    const eq = pt ? pt.equity : 0;
    const dep = pt ? pt.deposited : 0;
    const ret = dep > 0 ? ((eq - dep) / dep) * 100 : 0;
    rows.push({
      id: comp.summary.strategy,
      label: comp.summary.strategy_label,
      isPlayer: false,
      equity: eq,
      deposited: dep,
      returnPct: ret,
    });
  }

  rows.sort((a, b) => b.equity - a.equity);
  return rows.map((row, idx) => ({ ...row, rank: idx + 1 }));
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

export function buildManualChartMarkers(
  trades: ManualTrade[],
  currentDateStr: string | null,
  visibleBars: ReplayBar[],
  timezone: string,
  timeframe: Timeframe
): SeriesMarker<UTCTimestamp>[] {
  if (!currentDateStr || trades.length === 0 || visibleBars.length === 0) return [];
  const eligible = trades.filter((t) => t.date <= currentDateStr);
  if (eligible.length === 0) return [];

  const barTimeSet = new Set(visibleBars.map((b) => b.time));
  const bucketToBarTime = new Map<string, number>();
  for (const bar of visibleBars) {
    const dStr = barEpochToLocalDate(bar.time, timezone);
    const key = timeframe === '1W' ? isoDateToMondayKey(dStr) : dStr;
    bucketToBarTime.set(key, bar.time);
  }

  const markers: SeriesMarker<UTCTimestamp>[] = [];
  for (const tr of eligible) {
    let targetTime: number | undefined;
    if (timeframe === '1H' && barTimeSet.has(tr.timeSec)) {
      targetTime = tr.timeSec;
    } else {
      const key = timeframe === '1W' ? isoDateToMondayKey(tr.date) : tr.date;
      targetTime = bucketToBarTime.get(key);
    }
    if (targetTime === undefined) continue;
    markers.push({
      time: targetTime as UTCTimestamp,
      position: tr.side === 'buy' ? 'belowBar' : 'aboveBar',
      shape: tr.side === 'buy' ? 'arrowUp' : 'arrowDown',
      color: tr.side === 'buy' ? '#38bdf8' : '#f472b6',
      text: tr.side === 'buy' ? '매수' : '매도',
    });
  }

  markers.sort((a, b) => Number(a.time) - Number(b.time));
  return markers;
}

export function finalizePlayerBattle(
  state: ManualGameState,
  finalDateStr: string,
  finalPrice: number
): PlayerBattleResult {
  const settled = advanceManualGameDate(state, finalDateStr, finalPrice);
  const px = finalPrice > 0 ? finalPrice : settled.avgCost;
  const finalEquity = Number((settled.shares * px + settled.cash).toFixed(2));
  const totalDeposited = Number(settled.totalDeposited.toFixed(2));
  const netProfit = Number((finalEquity - totalDeposited).toFixed(2));
  const totalReturnPct =
    totalDeposited > 0 ? Number(((netProfit / totalDeposited) * 100).toFixed(2)) : 0;

  const startMs = Date.parse(`${settled.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${finalDateStr}T00:00:00Z`);
  const spanDays = Math.max(30, Math.round((endMs - startMs) / 86_400_000));
  const years = spanDays / 365.25;
  const cagrPct =
    totalDeposited > 0 && finalEquity > 0
      ? Number(((Math.pow(finalEquity / totalDeposited, 1 / years) - 1) * 100).toFixed(2))
      : -100;

  const aiComps = settled.aiBenchmark.comparisons;
  const dcaComp = aiComps.find((c) => c.summary.strategy === 'dca');
  const dcaRef = dcaComp ? findLatestCurvePoint(dcaComp.equity_curve, finalDateStr) : null;
  const dcaRet =
    dcaRef && dcaRef.deposited > 0
      ? ((dcaRef.equity - dcaRef.deposited) / dcaRef.deposited) * 100
      : dcaComp?.summary.total_return_pct ?? 0;
  const winVsDcaPct = Number((totalReturnPct - dcaRet).toFixed(2));

  const aiEquities = aiComps.map((c) => {
    const pt = findLatestCurvePoint(c.equity_curve, finalDateStr);
    return pt ? pt.equity : c.summary.final_equity;
  });
  const rank = 1 + aiEquities.filter((eq) => eq > finalEquity).length;
  const totalCompetitors = aiComps.length + 1;

  let grade: EndingGrade;
  let title: string;
  if (rank === 1 && totalReturnPct > 0) {
    grade = 'S';
    title = '월스트리트의 전설 (AI 전승!)';
  } else if (winVsDcaPct > 0 && totalReturnPct >= 15) {
    grade = 'A';
    title = '인간 지능의 승리';
  } else if (totalReturnPct >= 5) {
    grade = 'B';
    title = '아쉬운 타이밍, 소중한 경험';
  } else if (totalReturnPct >= -10) {
    grade = 'C';
    title = '변동성 생존자';
  } else {
    grade = 'D';
    title = 'AI에 패배한 개미';
  }

  const buyCount = settled.trades.filter((t) => t.side === 'buy').length;
  const sellCount = settled.trades.filter((t) => t.side === 'sell').length;
  const multiple = totalDeposited > 0 ? finalEquity / totalDeposited : 0;

  const ending: EndingCard = {
    grade,
    title,
    subtitle: `${settled.startDate} ~ ${finalDateStr} 블라인드 대결에서 5자 중 ${rank}위, 원금 대비 ${multiple.toFixed(2)}배(${totalReturnPct >= 0 ? '+' : ''}${totalReturnPct.toFixed(2)}%)를 달성했습니다.`,
    highlights: [
      `AI 4종 대결 순위 ${rank}위 / ${totalCompetitors}명 (DCA 대비 ${winVsDcaPct >= 0 ? '+' : ''}${winVsDcaPct.toFixed(2)}%p)`,
      `직접 매수 ${buyCount}회 · 매도 ${sellCount}회 체결 · 최대 낙폭 ${settled.maxDrawdownPct.toFixed(1)}%`,
    ],
  };

  return {
    rank,
    totalCompetitors,
    finalEquity,
    finalCash: Number(settled.cash.toFixed(2)),
    totalDeposited,
    netProfit,
    totalReturnPct,
    cagrPct,
    maxDrawdownPct: Number(settled.maxDrawdownPct.toFixed(2)),
    realizedPnl: Number(settled.realizedPnl.toFixed(2)),
    buyCount,
    sellCount,
    winVsDcaPct,
    ending,
    equityCurve: settled.equityHistory,
  };
}
