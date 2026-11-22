import { ApiHttpError, getDailyBarsForSymbol, type DailyBar, type WorkerEnv } from './marketData';

type StrategyType = 'dca' | 'lump_sum' | 'dip_buy' | 'ma_weighted';
type FrequencyType = 'daily' | 'weekly' | 'monthly';
type CurrencyType = 'KRW' | 'USD';
type EndingGrade = 'S' | 'A' | 'B' | 'C' | 'D';

interface DipTier {
  drop_pct: number;
  buy_ratio: number;
}

interface StrategyParams {
  dip_tiers: DipTier[];
  dip_cooldown_days: number;
  ma_window: number;
  ma_above_mult: number;
  ma_below_mult: number;
}

export interface SimulateRequest {
  allocations: Array<{ symbol: string; weight: number }>;
  start_date: string;
  end_date: string;
  currency?: CurrencyType;
  initial_capital?: number;
  recurring_amount?: number;
  frequency?: FrequencyType;
  strategy?: StrategyType;
  strategy_params?: Partial<StrategyParams>;
}

const DEFAULT_PARAMS: StrategyParams = {
  dip_tiers: [
    { drop_pct: 5, buy_ratio: 0.25 },
    { drop_pct: 10, buy_ratio: 0.35 },
    { drop_pct: 20, buy_ratio: 0.5 },
    { drop_pct: 30, buy_ratio: 1.0 },
  ],
  dip_cooldown_days: 5,
  ma_window: 120,
  ma_above_mult: 0.5,
  ma_below_mult: 2.0,
};

const STRATEGY_LABELS: Record<StrategyType, string> = {
  dca: '정기 적립식 (DCA)',
  lump_sum: '거치식 (Lump Sum)',
  dip_buy: '고점 대비 하락 분할매수',
  ma_weighted: '이평선 가중 분할매수',
};

const ALL_STRATEGIES: StrategyType[] = ['dca', 'lump_sum', 'dip_buy', 'ma_weighted'];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function isoWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${weekNo}`;
}

function buildRecurringIndices(calendar: string[], frequency: FrequencyType): Set<number> {
  if (calendar.length === 0) return new Set();
  if (frequency === 'daily') return new Set(calendar.map((_, i) => i));
  const out = new Set<number>([0]);
  if (frequency === 'weekly') {
    let prev = isoWeekKey(calendar[0]);
    for (let i = 1; i < calendar.length; i += 1) {
      const cur = isoWeekKey(calendar[i]);
      if (cur !== prev) {
        out.add(i);
        prev = cur;
      }
    }
    return out;
  }
  let prevYm = calendar[0].slice(0, 7);
  for (let i = 1; i < calendar.length; i += 1) {
    const curYm = calendar[i].slice(0, 7);
    if (curYm !== prevYm) {
      out.add(i);
      prevYm = curYm;
    }
  }
  return out;
}

function reasonLabel(reason: string, maWindow: number): string {
  if (reason === 'initial') return '초기 시드 매수';
  if (reason === 'dca') return '정기 적립 매수';
  if (reason === 'lump_sum') return '거치식 일괄 매수';
  if (reason.startsWith('dip_-')) return `고점 -${reason.slice(5)} 하락 분할매수`;
  if (reason === 'ma_above') return `${maWindow}일 이평선 위 축소 매수`;
  if (reason === 'ma_below') return `${maWindow}일 이평선 아래 집중 매수`;
  return reason;
}

function downsampleCurve(
  timeline: Array<{ date: string; equity: number; deposited: number }>,
  maxPoints = 450
) {
  const n = timeline.length;
  if (n <= maxPoints) {
    return timeline.map((p) => ({ date: p.date, equity: p.equity, deposited: p.deposited }));
  }
  const step = (n - 1) / (maxPoints - 1);
  const idxSet = new Set<number>([0, n - 1]);
  for (let k = 0; k < maxPoints; k += 1) {
    idxSet.add(Math.min(n - 1, Math.round(k * step)));
  }
  return Array.from(idxSet)
    .sort((a, b) => a - b)
    .map((i) => ({
      date: timeline[i].date,
      equity: timeline[i].equity,
      deposited: timeline[i].deposited,
    }));
}

export async function runSimulation(env: WorkerEnv, req: SimulateRequest) {
  const allocs = req.allocations ?? [];
  if (allocs.length === 0 || allocs.length > 10) {
    throw new ApiHttpError(
      400,
      'INVALID_ALLOCATION',
      '포트폴리오는 1개 이상 10개 이하의 종목으로 구성해야 합니다.'
    );
  }
  const seen = new Set<string>();
  let wSum = 0;
  const rawAllocs: Array<{ symbol: string; weight: number }> = [];
  for (const item of allocs) {
    const sym = (item.symbol ?? '').trim().toUpperCase();
    if (!sym) throw new ApiHttpError(400, 'INVALID_ALLOCATION', '비어 있는 심볼이 포함되어 있습니다.');
    if (seen.has(sym)) throw new ApiHttpError(400, 'INVALID_ALLOCATION', `중복된 심볼이 있습니다: ${sym}`);
    if (!Number.isFinite(item.weight) || item.weight <= 0) {
      throw new ApiHttpError(400, 'INVALID_ALLOCATION', `종목 '${sym}'의 비중은 0보다 커야 합니다.`);
    }
    seen.add(sym);
    rawAllocs.push({ symbol: sym, weight: Number(item.weight) });
    wSum += Number(item.weight);
  }
  if (Math.abs(wSum - 1.0) > 0.005) {
    throw new ApiHttpError(
      400,
      'INVALID_ALLOCATION',
      `포트폴리오 비중 합계는 100%여야 합니다 (현재 ${(wSum * 100).toFixed(1)}%).`
    );
  }
  const normAllocs = rawAllocs.map((a) => ({ symbol: a.symbol, weight: a.weight / wSum }));

  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(req.start_date) || !dateRe.test(req.end_date) || req.start_date >= req.end_date) {
    throw new ApiHttpError(400, 'INVALID_DATE_RANGE', '시작일은 종료일보다 이전이어야 합니다.');
  }

  const currency: CurrencyType = req.currency === 'USD' ? 'USD' : 'KRW';
  const initialCapital = req.initial_capital ?? 10_000_000;
  const recurringAmount = req.recurring_amount ?? 1_000_000;
  const frequency: FrequencyType = req.frequency ?? 'monthly';
  const selectedStrategy: StrategyType = req.strategy ?? 'dca';

  if (!Number.isFinite(initialCapital) || initialCapital < 0 || !Number.isFinite(recurringAmount) || recurringAmount < 0) {
    throw new ApiHttpError(400, 'INVALID_SIMULATION_PARAMS', '투자 금액은 0 이상의 숫자여야 합니다.');
  }
  if (initialCapital === 0 && recurringAmount === 0) {
    throw new ApiHttpError(
      400,
      'INVALID_SIMULATION_PARAMS',
      '초기 자금과 정기 투입금 중 하나 이상은 0보다 커야 합니다.'
    );
  }

  const params: StrategyParams = {
    dip_tiers: req.strategy_params?.dip_tiers?.length
      ? req.strategy_params.dip_tiers
      : DEFAULT_PARAMS.dip_tiers,
    dip_cooldown_days: req.strategy_params?.dip_cooldown_days ?? DEFAULT_PARAMS.dip_cooldown_days,
    ma_window: req.strategy_params?.ma_window ?? DEFAULT_PARAMS.ma_window,
    ma_above_mult: req.strategy_params?.ma_above_mult ?? DEFAULT_PARAMS.ma_above_mult,
    ma_below_mult: req.strategy_params?.ma_below_mult ?? DEFAULT_PARAMS.ma_below_mult,
  };

  // Load constituent daily bars in parallel
  const loaded = await Promise.all(
    normAllocs.map(async (a) => {
      const { spec, bars } = await getDailyBarsForSymbol(env, a.symbol);
      return { spec, bars, weight: a.weight };
    })
  );

  let effectiveStart = req.start_date;
  let effectiveEnd = req.end_date;
  for (const item of loaded) {
    if (item.bars[0].time > effectiveStart) effectiveStart = item.bars[0].time;
    const lastD = item.bars[item.bars.length - 1].time;
    if (lastD < effectiveEnd) effectiveEnd = lastD;
  }
  if (effectiveStart >= effectiveEnd) {
    throw new ApiHttpError(
      400,
      'INVALID_DATE_RANGE',
      `선택한 종목들의 공통 거래 구간(${effectiveStart} ~ ${effectiveEnd})이 부족합니다.`
    );
  }
  const notice =
    effectiveStart !== req.start_date || effectiveEnd !== req.end_date
      ? `구성 종목의 상장일·최신일 차이로 시뮬레이션 기간이 ${effectiveStart} ~ ${effectiveEnd}로 자동 조정되었습니다.`
      : null;

  const dateSet = new Set<string>();
  for (const item of loaded) {
    for (const b of item.bars) {
      if (b.time >= effectiveStart && b.time <= effectiveEnd) dateSet.add(b.time);
    }
  }
  const calendar = Array.from(dateSet).sort();
  if (calendar.length < 2) {
    throw new ApiHttpError(400, 'INVALID_DATE_RANGE', '지정한 기간에 최소 2거래일 이상의 데이터가 필요합니다.');
  }

  // Align prices, open flags, and warmed-up rolling SMA
  const prices = new Map<string, number[]>();
  const isOpen = new Map<string, boolean[]>();
  const smaMap = new Map<string, number[]>();
  const resolvedAllocs = loaded.map((item) => ({
    symbol: item.spec.symbol,
    name: item.spec.name,
    weight: round6(item.weight),
  }));

  for (const item of loaded) {
    const sym = item.spec.symbol;
    const bars: DailyBar[] = item.bars;
    const closeByDate = new Map<string, number>();
    const smaByDate = new Map<string, number>();
    let rollingSum = 0;
    const win = Math.max(2, params.ma_window);
    for (let i = 0; i < bars.length; i += 1) {
      rollingSum += bars[i].close;
      if (i >= win) rollingSum -= bars[i - win].close;
      const denom = Math.min(i + 1, win);
      closeByDate.set(bars[i].time, bars[i].close);
      smaByDate.set(bars[i].time, rollingSum / denom);
    }

    let lastClose = bars[0].close;
    let lastSma = smaByDate.get(bars[0].time) ?? lastClose;
    for (const b of bars) {
      if (b.time <= effectiveStart) {
        lastClose = b.close;
        lastSma = smaByDate.get(b.time) ?? lastClose;
      } else {
        break;
      }
    }

    const symP: number[] = [];
    const symO: boolean[] = [];
    const symS: number[] = [];
    for (const d of calendar) {
      const c = closeByDate.get(d);
      if (c !== undefined) {
        lastClose = c;
        lastSma = smaByDate.get(d) ?? c;
        symO.push(true);
      } else {
        symO.push(false);
      }
      symP.push(lastClose);
      symS.push(lastSma);
    }
    prices.set(sym, symP);
    isOpen.set(sym, symO);
    smaMap.set(sym, symS);
  }

  const recurringIndices = buildRecurringIndices(calendar, frequency);
  const totalPlannedCapital = initialCapital + recurringAmount * recurringIndices.size;
  if (totalPlannedCapital <= 0) {
    throw new ApiHttpError(400, 'INVALID_SIMULATION_PARAMS', '선택한 기간 내 총 투입 예정금이 0입니다.');
  }

  const sortedTiers = params.dip_tiers.slice().sort((a, b) => a.drop_pct - b.drop_pct);
  const symbols = resolvedAllocs.map((a) => a.symbol);
  const weights = new Map(resolvedAllocs.map((a) => [a.symbol, a.weight]));
  const basePrices = new Map(symbols.map((s) => [s, prices.get(s)![0]]));

  const runOne = (strategy: StrategyType) => {
    const shares = new Map(symbols.map((s) => [s, 0]));
    const costBasis = new Map(symbols.map((s) => [s, 0]));
    const pendingCash = new Map(symbols.map((s) => [s, 0]));
    const pendingReason = new Map(symbols.map((s) => [s, 'dca']));

    let freeCash = 0;
    let totalDeposited = 0;
    let indexPeak = 1.0;
    let lastDipDay: number | null = null;
    let peakEquity = 0;
    let peakDate = calendar[0];
    let maxDrawdownPct = 0;
    let troughDate = calendar[0];

    const trades: Array<{
      date: string;
      symbol: string;
      amount: number;
      price: number;
      shares: number;
      reason: string;
      reason_label: string;
    }> = [];

    const timeline: Array<{
      date: string;
      equity: number;
      deposited: number;
      cash: number;
      return_pct: number;
      drawdown_pct: number;
      holdings: Array<{
        symbol: string;
        shares: number;
        price: number;
        value: number;
        cost_basis: number;
        return_pct: number;
      }>;
    }> = [];

    const executeBuy = (dayIdx: number, sym: string, amount: number, reason: string) => {
      if (amount <= 1e-9) return;
      const spend = Math.min(amount, freeCash);
      if (spend <= 1e-9) return;
      freeCash -= spend;
      if (isOpen.get(sym)![dayIdx]) {
        const px = prices.get(sym)![dayIdx];
        const qty = spend / px;
        shares.set(sym, shares.get(sym)! + qty);
        costBasis.set(sym, costBasis.get(sym)! + spend);
        trades.push({
          date: calendar[dayIdx],
          symbol: sym,
          amount: round2(spend),
          price: round4(px),
          shares: round6(qty),
          reason,
          reason_label: reasonLabel(reason, params.ma_window),
        });
      } else {
        pendingCash.set(sym, pendingCash.get(sym)! + spend);
        pendingReason.set(sym, reason);
      }
    };

    for (let i = 0; i < calendar.length; i += 1) {
      // Flush pending holiday orders
      for (const sym of symbols) {
        const q = pendingCash.get(sym)!;
        if (q > 1e-9 && isOpen.get(sym)![i]) {
          const px = prices.get(sym)![i];
          const qty = q / px;
          shares.set(sym, shares.get(sym)! + qty);
          costBasis.set(sym, costBasis.get(sym)! + q);
          pendingCash.set(sym, 0);
          const r = pendingReason.get(sym)!;
          trades.push({
            date: calendar[i],
            symbol: sym,
            amount: round2(q),
            price: round4(px),
            shares: round6(qty),
            reason: r,
            reason_label: reasonLabel(r, params.ma_window),
          });
        }
      }

      const deposit =
        strategy === 'lump_sum'
          ? i === 0
            ? totalPlannedCapital
            : 0
          : (i === 0 ? initialCapital : 0) + (recurringIndices.has(i) ? recurringAmount : 0);

      if (deposit > 0) {
        freeCash += deposit;
        totalDeposited += deposit;
      }

      if (strategy === 'lump_sum' && deposit > 0) {
        for (const sym of symbols) executeBuy(i, sym, deposit * weights.get(sym)!, 'lump_sum');
      } else if (strategy === 'dca' && deposit > 0) {
        const r = i === 0 && initialCapital > 0 ? 'initial' : 'dca';
        for (const sym of symbols) executeBuy(i, sym, deposit * weights.get(sym)!, r);
      } else if (strategy === 'dip_buy') {
        let idxVal = 0;
        for (const sym of symbols) {
          idxVal += weights.get(sym)! * (prices.get(sym)![i] / basePrices.get(sym)!);
        }
        if (idxVal > indexPeak) indexPeak = idxVal;
        const dd = indexPeak > 0 ? (idxVal / indexPeak - 1) * 100 : 0;
        const cooldownOk = lastDipDay === null || i - lastDipDay >= params.dip_cooldown_days;
        if (freeCash > 1e-6 && cooldownOk) {
          let triggered: DipTier | null = null;
          for (const tier of sortedTiers) {
            if (dd <= -tier.drop_pct + 1e-9) triggered = tier;
          }
          if (triggered) {
            const deploy = freeCash * triggered.buy_ratio;
            const r = `dip_-${triggered.drop_pct}%`;
            for (const sym of symbols) executeBuy(i, sym, deploy * weights.get(sym)!, r);
            lastDipDay = i;
          }
        }
      } else if (strategy === 'ma_weighted' && deposit > 0 && freeCash > 1e-9) {
        const desired = new Map<string, number>();
        const reasons = new Map<string, string>();
        let totalDesired = 0;
        for (const sym of symbols) {
          const base = deposit * weights.get(sym)!;
          if (prices.get(sym)![i] >= smaMap.get(sym)![i]) {
            const d = base * params.ma_above_mult;
            desired.set(sym, d);
            reasons.set(sym, 'ma_above');
            totalDesired += d;
          } else {
            const d = base * params.ma_below_mult;
            desired.set(sym, d);
            reasons.set(sym, 'ma_below');
            totalDesired += d;
          }
        }
        if (totalDesired > 1e-9) {
          const scale = Math.min(1, freeCash / totalDesired);
          for (const sym of symbols) {
            const amt = desired.get(sym)! * scale;
            if (amt > 1e-9) executeBuy(i, sym, amt, reasons.get(sym)!);
          }
        }
      }

      let holdingsVal = 0;
      const holdings = symbols.map((sym) => {
        const px = prices.get(sym)![i];
        const sh = shares.get(sym)!;
        const val = sh * px;
        holdingsVal += val;
        const cb = costBasis.get(sym)!;
        const hRet = cb > 1e-9 ? ((val - cb) / cb) * 100 : 0;
        return {
          symbol: sym,
          shares: round6(sh),
          price: round4(px),
          value: round2(val),
          cost_basis: round2(cb),
          return_pct: round2(hRet),
        };
      });

      let pendingSum = 0;
      for (const v of pendingCash.values()) pendingSum += v;
      const totalCash = freeCash + pendingSum;
      const equity = holdingsVal + totalCash;
      const retPct = totalDeposited > 1e-9 ? ((equity - totalDeposited) / totalDeposited) * 100 : 0;

      if (equity > peakEquity) {
        peakEquity = equity;
        peakDate = calendar[i];
      }
      const ddPct = peakEquity > 1e-9 ? ((equity - peakEquity) / peakEquity) * 100 : 0;
      if (ddPct < maxDrawdownPct) {
        maxDrawdownPct = ddPct;
        troughDate = calendar[i];
      }

      timeline.push({
        date: calendar[i],
        equity: round2(equity),
        deposited: round2(totalDeposited),
        cash: round2(totalCash),
        return_pct: round2(retPct),
        drawdown_pct: round2(ddPct),
        holdings,
      });
    }

    const finalPt = timeline[timeline.length - 1];
    const deposited = round2(totalDeposited);
    const netProfit = round2(finalPt.equity - deposited);
    const totalReturnPct = deposited > 0 ? round2(((finalPt.equity - deposited) / deposited) * 100) : 0;
    const spanDays = Math.max(
      30,
      Math.round((Date.parse(`${effectiveEnd}T00:00:00Z`) - Date.parse(`${effectiveStart}T00:00:00Z`)) / 86_400_000)
    );
    const years = spanDays / 365.25;
    const cagrPct =
      deposited > 0 && finalPt.equity > 0
        ? round2((Math.pow(finalPt.equity / deposited, 1 / years) - 1) * 100)
        : -100;

    return {
      summary: {
        strategy,
        strategy_label: STRATEGY_LABELS[strategy],
        total_deposited: deposited,
        final_equity: finalPt.equity,
        final_cash: finalPt.cash,
        net_profit: netProfit,
        total_return_pct: totalReturnPct,
        cagr_pct: cagrPct,
        max_drawdown_pct: round2(maxDrawdownPct),
        buy_count: trades.length,
        peak_date: peakDate,
        peak_equity: round2(peakEquity),
        trough_date: troughDate,
        trough_drawdown_pct: round2(maxDrawdownPct),
        win_vs_dca_pct: 0,
      },
      timeline,
      trades,
    };
  };

  const runs = new Map(ALL_STRATEGIES.map((s) => [s, runOne(s)]));
  const dcaRet = runs.get('dca')!.summary.total_return_pct;
  for (const run of runs.values()) {
    run.summary.win_vs_dca_pct = round2(run.summary.total_return_pct - dcaRet);
  }

  const ranked = ALL_STRATEGIES.slice().sort((a, b) => {
    const ra = runs.get(a)!.summary;
    const rb = runs.get(b)!.summary;
    return rb.final_equity - ra.final_equity || rb.cagr_pct - ra.cagr_pct;
  });

  const comparisons = ranked.map((strat, idx) => ({
    rank: idx + 1,
    summary: runs.get(strat)!.summary,
    equity_curve: downsampleCurve(runs.get(strat)!.timeline),
  }));

  const sel = runs.get(selectedStrategy)!;
  const s = sel.summary;
  const cashRatio = s.final_equity > 0 ? s.final_cash / s.final_equity : 0;

  let grade: EndingGrade;
  if ((s.total_return_pct >= 100 && s.cagr_pct >= 12) || s.total_return_pct >= 200) grade = 'S';
  else if (s.total_return_pct >= 40 && s.cagr_pct >= 7) grade = 'A';
  else if (s.total_return_pct >= 10 && s.cagr_pct >= 2) grade = 'B';
  else if (s.total_return_pct >= -10) grade = 'C';
  else grade = 'D';

  let title: string;
  if (s.strategy === 'dip_buy' && cashRatio >= 0.45 && s.win_vs_dca_pct < 0) title = '현금 대기의 역설';
  else if (s.strategy === 'dip_buy' && s.win_vs_dca_pct >= 5) title = '폭락장의 포식자';
  else if (s.strategy === 'ma_weighted' && s.win_vs_dca_pct >= 3) title = '이평선 스나이퍼';
  else if (s.strategy === 'lump_sum' && (grade === 'S' || grade === 'A')) title = '야수의 심장, 올인 마스터';
  else if (s.strategy === 'dca' && (grade === 'S' || grade === 'A')) title = '꾸준한 적립의 승리자';
  else if (s.max_drawdown_pct <= -35 && s.total_return_pct > 0) title = '강철 멘탈의 생존자';
  else {
    const defaults: Record<EndingGrade, string> = {
      S: '전설의 복리 마스터',
      A: '숙련된 타임머신 투자자',
      B: '안정적 자산 설계자',
      C: '버티기의 미학',
      D: '역사의 수업료',
    };
    title = defaults[grade];
  }

  const multiple = s.total_deposited > 0 ? s.final_equity / s.total_deposited : 0;
  const retSign = s.total_return_pct >= 0 ? '+' : '';
  const highlights: string[] = [];
  if (s.strategy !== 'dca') {
    highlights.push(
      `정기 적립식(DCA) 대비 ${s.win_vs_dca_pct >= 0 ? '+' : ''}${s.win_vs_dca_pct.toFixed(2)}%p 차이`
    );
  } else {
    highlights.push(`총 ${s.buy_count}회 기계적 분할 체결 완주`);
  }
  highlights.push(
    `연평균 수익률(CAGR) ${s.cagr_pct >= 0 ? '+' : ''}${s.cagr_pct.toFixed(2)}% · 최대 낙폭(MDD) ${s.max_drawdown_pct.toFixed(2)}%`
  );
  highlights.push(
    cashRatio >= 0.2
      ? `종료 시점 미투입 대기 현금 비중 ${(cashRatio * 100).toFixed(1)}%`
      : `최고 평가 시점 ${s.peak_date} · 최저 낙폭 시점 ${s.trough_date}`
  );

  return {
    currency,
    effective_start_date: effectiveStart,
    effective_end_date: effectiveEnd,
    notice,
    allocations: resolvedAllocs,
    selected: {
      summary: s,
      ending: {
        grade,
        title,
        subtitle: `${effectiveStart} ~ ${effectiveEnd} 구간에서 ${s.strategy_label} 전략으로 원금 대비 ${multiple.toFixed(2)}배(${retSign}${s.total_return_pct.toFixed(2)}%)를 기록했습니다.`,
        highlights,
      },
      timeline: sel.timeline,
      trades: sel.trades,
    },
    comparisons,
  };
}
