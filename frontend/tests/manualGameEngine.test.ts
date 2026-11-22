import { describe, expect, it } from 'vitest';
import type { SimulateResponse } from '../src/api/client';
import {
  advanceManualGameDate,
  buildManualChartMarkers,
  computeLiveBattleLeaderboard,
  createManualGame,
  executeManualBuy,
  executeManualSell,
  finalizePlayerBattle,
} from '../src/engine/manualGameEngine';
import type { ReplayBar } from '../src/engine/types';

const MOCK_AI_SIM: SimulateResponse = {
  currency: 'KRW',
  effective_start_date: '2020-01-02',
  effective_end_date: '2020-03-02',
  notice: null,
  allocations: [{ symbol: '^GSPC', name: 'S&P 500', weight: 1.0 }],
  selected: {
    summary: {
      strategy: 'dca',
      strategy_label: '정기 적립식 (DCA)',
      total_deposited: 3_000_000,
      final_equity: 3_150_000,
      final_cash: 0,
      net_profit: 150_000,
      total_return_pct: 5.0,
      cagr_pct: 35.0,
      max_drawdown_pct: -10.0,
      buy_count: 3,
      peak_date: '2020-03-02',
      peak_equity: 3_150_000,
      trough_date: '2020-02-03',
      trough_drawdown_pct: -10.0,
      win_vs_dca_pct: 0,
    },
    ending: { grade: 'B', title: 'DCA', subtitle: 'sub', highlights: [] },
    timeline: [
      {
        date: '2020-01-02',
        equity: 1_000_000,
        deposited: 1_000_000,
        cash: 0,
        return_pct: 0,
        drawdown_pct: 0,
        holdings: [],
      },
      {
        date: '2020-02-03',
        equity: 1_800_000,
        deposited: 2_000_000,
        cash: 0,
        return_pct: -10,
        drawdown_pct: -10,
        holdings: [],
      },
      {
        date: '2020-03-02',
        equity: 3_150_000,
        deposited: 3_000_000,
        cash: 0,
        return_pct: 5,
        drawdown_pct: 0,
        holdings: [],
      },
    ],
    trades: [],
  },
  comparisons: [
    {
      rank: 1,
      summary: {
        strategy: 'dca',
        strategy_label: '정기 적립식 (DCA)',
        total_deposited: 3_000_000,
        final_equity: 3_150_000,
        final_cash: 0,
        net_profit: 150_000,
        total_return_pct: 5.0,
        cagr_pct: 35.0,
        max_drawdown_pct: -10.0,
        buy_count: 3,
        peak_date: '2020-03-02',
        peak_equity: 3_150_000,
        trough_date: '2020-02-03',
        trough_drawdown_pct: -10.0,
        win_vs_dca_pct: 0,
      },
      equity_curve: [
        { date: '2020-01-02', equity: 1_000_000, deposited: 1_000_000 },
        { date: '2020-02-03', equity: 1_800_000, deposited: 2_000_000 },
        { date: '2020-03-02', equity: 3_150_000, deposited: 3_000_000 },
      ],
    },
    {
      rank: 2,
      summary: {
        strategy: 'lump_sum',
        strategy_label: '거치식 (Lump Sum)',
        total_deposited: 3_000_000,
        final_equity: 3_000_000,
        final_cash: 0,
        net_profit: 0,
        total_return_pct: 0,
        cagr_pct: 0,
        max_drawdown_pct: -20.0,
        buy_count: 1,
        peak_date: '2020-01-02',
        peak_equity: 3_000_000,
        trough_date: '2020-02-03',
        trough_drawdown_pct: -20.0,
        win_vs_dca_pct: -5.0,
      },
      equity_curve: [
        { date: '2020-01-02', equity: 3_000_000, deposited: 3_000_000 },
        { date: '2020-02-03', equity: 2_400_000, deposited: 3_000_000 },
        { date: '2020-03-02', equity: 3_000_000, deposited: 3_000_000 },
      ],
    },
  ],
};

describe('manualGameEngine', () => {
  it('syncs scheduled cash deposits fairly with AI timeline and tracks buy/sell PnL accurately', () => {
    let g = createManualGame(MOCK_AI_SIM);
    expect(g.depositSchedule).toEqual([
      { date: '2020-01-02', amount: 1_000_000 },
      { date: '2020-02-03', amount: 1_000_000 },
      { date: '2020-03-02', amount: 1_000_000 },
    ]);

    // Advance to Day 1 -> 1,000,000 deposited
    g = advanceManualGameDate(g, '2020-01-02', 100);
    expect(g.cash).toBe(1_000_000);
    expect(g.totalDeposited).toBe(1_000_000);

    // Wait in cash until dip on 2020-02-03 (price drops to 80), receive 2nd deposit
    g = advanceManualGameDate(g, '2020-02-03', 80);
    expect(g.cash).toBe(2_000_000);
    expect(g.totalDeposited).toBe(2_000_000);

    // Buy 100% at the bottom (price = 80) -> 25,000 shares
    g = executeManualBuy(g, 1.0, 1580740200, '2020-02-03', 80);
    expect(g.cash).toBe(0);
    expect(g.shares).toBeCloseTo(25_000, 4);
    expect(g.avgCost).toBeCloseTo(80, 4);

    // Rebound on 2020-03-02 to price 120 -> 3rd deposit arrives (+1M cash)
    g = advanceManualGameDate(g, '2020-03-02', 120);
    // Sell 50% at 120 -> 12,500 shares sold -> proceeds 1,500,000, realized PnL = (120-80)*12500 = +500,000
    g = executeManualSell(g, 0.5, 1583159400, '2020-03-02', 120);
    expect(g.shares).toBeCloseTo(12_500, 4);
    expect(g.realizedPnl).toBeCloseTo(500_000, 1);
    expect(g.cash).toBeCloseTo(2_500_000, 1);

    // Final equity = 12,500 * 120 (1.5M) + 2.5M cash = 4,000,000 -> beats all AI strategies!
    const battle = finalizePlayerBattle(g, '2020-03-02', 120);
    expect(battle.finalEquity).toBeCloseTo(4_000_000, 1);
    expect(battle.rank).toBe(1);
    expect(battle.ending.grade).toBe('S');
    expect(battle.ending.title).toContain('전설');
  });

  it('builds live leaderboard without future leakage and renders buy/sell markers', () => {
    let g = createManualGame(MOCK_AI_SIM);
    g = advanceManualGameDate(g, '2020-01-02', 100);
    g = executeManualBuy(g, 0.5, 1577975400, '2020-01-02', 100);
    g = executeManualSell(g, 0.5, 1577979000, '2020-01-02', 105);

    const lb = computeLiveBattleLeaderboard(g, '2020-01-02', 105);
    expect(lb).toHaveLength(3); // Player + 2 mock AI
    // On 2020-01-02, AI DCA equity must be 1,000,000 (NOT future 3,150,000)
    const dcaRow = lb.find((r) => r.id === 'dca')!;
    expect(dcaRow.equity).toBe(1_000_000);

    const bars: ReplayBar[] = [
      {
        time: 1577975400,
        open: 100,
        high: 102,
        low: 99,
        close: 101,
        volume: 10,
        source: 'interpolated',
        isContext: false,
      },
      {
        time: 1577979000,
        open: 101,
        high: 106,
        low: 101,
        close: 105,
        volume: 10,
        source: 'interpolated',
        isContext: false,
      },
    ];
    const markers = buildManualChartMarkers(g.trades, '2020-01-02', bars, 'America/New_York', '1H');
    expect(markers).toHaveLength(2);
    expect(markers[0].shape).toBe('arrowUp');
    expect(markers[1].shape).toBe('arrowDown');
  });
});
