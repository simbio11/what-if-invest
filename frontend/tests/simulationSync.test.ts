import { describe, expect, it } from 'vitest';
import type { SimulateResponse, TradeRecord } from '../src/api/client';
import {
  buildVisibleChartMarkers,
  computeLiveHudSnapshot,
  findTimelineIndexAtDate,
  formatMoney,
} from '../src/engine/simulationSync';
import type { ReplayBar } from '../src/engine/types';

const SAMPLE_SIM: SimulateResponse = {
  currency: 'KRW',
  effective_start_date: '2020-01-02',
  effective_end_date: '2020-01-06',
  notice: null,
  allocations: [
    { symbol: '^GSPC', name: 'S&P 500', weight: 0.6 },
    { symbol: '^IXIC', name: 'NASDAQ 종합', weight: 0.4 },
  ],
  selected: {
    summary: {
      strategy: 'dip_buy',
      strategy_label: '고점 대비 하락 분할매수',
      total_deposited: 2000000,
      final_equity: 2150000,
      final_cash: 500000,
      net_profit: 150000,
      total_return_pct: 7.5,
      cagr_pct: 12.0,
      max_drawdown_pct: -8.5,
      buy_count: 2,
      peak_date: '2020-01-06',
      peak_equity: 2150000,
      trough_date: '2020-01-03',
      trough_drawdown_pct: -8.5,
      win_vs_dca_pct: 1.5,
    },
    ending: {
      grade: 'B',
      title: '안정적 자산 설계자',
      subtitle: '요약',
      highlights: ['하이라이트'],
    },
    timeline: [
      {
        date: '2020-01-02',
        equity: 1000000,
        deposited: 1000000,
        cash: 400000,
        return_pct: 0,
        drawdown_pct: 0,
        holdings: [
          { symbol: '^GSPC', shares: 2000, price: 200, value: 400000, cost_basis: 400000, return_pct: 0 },
          { symbol: '^IXIC', shares: 1000, price: 200, value: 200000, cost_basis: 200000, return_pct: 0 },
        ],
      },
      {
        date: '2020-01-03',
        equity: 920000,
        deposited: 1000000,
        cash: 400000,
        return_pct: -8.0,
        drawdown_pct: -8.0,
        holdings: [
          { symbol: '^GSPC', shares: 2, price: 160, value: 320000, cost_basis: 400000, return_pct: -20 },
          { symbol: '^IXIC', shares: 1, price: 200, value: 200000, cost_basis: 200000, return_pct: 0 },
        ],
      },
      {
        date: '2020-01-06',
        equity: 2150000,
        deposited: 2000000,
        cash: 500000,
        return_pct: 7.5,
        drawdown_pct: 0,
        holdings: [
          { symbol: '^GSPC', shares: 5, price: 230, value: 1150000, cost_basis: 1000000, return_pct: 15 },
          { symbol: '^IXIC', shares: 2, price: 250, value: 500000, cost_basis: 500000, return_pct: 0 },
        ],
      },
    ],
    trades: [
      {
        date: '2020-01-02',
        symbol: '^GSPC',
        amount: 400000,
        price: 200,
        shares: 2,
        reason: 'initial',
        reason_label: '초기 시드 매수',
      },
      {
        date: '2020-01-03',
        symbol: '^GSPC',
        amount: 300000,
        price: 160,
        shares: 1.875,
        reason: 'dip_-10%',
        reason_label: '고점 -10% 하락 분할매수',
      },
      {
        date: '2020-01-06',
        symbol: '^GSPC',
        amount: 300000,
        price: 230,
        shares: 1.304,
        reason: 'dca',
        reason_label: '정기 적립 매수',
      },
      {
        date: '2020-01-02',
        symbol: '^IXIC',
        amount: 200000,
        price: 200,
        shares: 1,
        reason: 'initial',
        reason_label: '초기 시드 매수',
      },
    ],
  },
  comparisons: [],
};

const SAMPLE_BARS: ReplayBar[] = [
  {
    time: 1577975400, // 2020-01-02 09:30 ET
    open: 200,
    high: 205,
    low: 198,
    close: 200,
    volume: 100,
    source: 'interpolated',
    isContext: false,
  },
  {
    time: 1577993400, // 2020-01-02 14:30 ET
    open: 200,
    high: 204,
    low: 199,
    close: 201,
    volume: 100,
    source: 'interpolated',
    isContext: false,
  },
  {
    time: 1578061800, // 2020-01-03 09:30 ET
    open: 180,
    high: 185,
    low: 158,
    close: 160,
    volume: 100,
    source: 'interpolated',
    isContext: false,
  },
  {
    time: 1578321000, // 2020-01-06 09:30 ET
    open: 210,
    high: 235,
    low: 209,
    close: 230,
    volume: 100,
    source: 'interpolated',
    isContext: false,
  },
];

describe('simulationSync helpers', () => {
  it('formats KRW and USD currency amounts cleanly', () => {
    expect(formatMoney(12500000, 'KRW')).toBe('₩12,500,000');
    expect(formatMoney(150000000, 'KRW', true)).toBe('₩1.50억');
    expect(formatMoney(12500, 'USD')).toBe('$12,500');
    expect(formatMoney(-45.5, 'USD')).toBe('-$45.50');
  });

  it('finds timeline index without leaking future days', () => {
    expect(findTimelineIndexAtDate(SAMPLE_SIM.selected.timeline, '2019-12-31')).toBe(-1);
    expect(findTimelineIndexAtDate(SAMPLE_SIM.selected.timeline, '2020-01-02')).toBe(0);
    expect(findTimelineIndexAtDate(SAMPLE_SIM.selected.timeline, '2020-01-04')).toBe(1);
    expect(findTimelineIndexAtDate(SAMPLE_SIM.selected.timeline, '2020-01-06')).toBe(2);
  });

  it('computes live intraday equity and hides future trades and future MDD', () => {
    // At 2020-01-02 (before the -8% crash on 2020-01-03), live ^GSPC jumps to 250
    const hud = computeLiveHudSnapshot(SAMPLE_SIM, '2020-01-02', '^GSPC', 250);
    expect(hud.started).toBe(true);
    // 2 shares * 250 = 500,000 + ^IXIC 200,000 + cash 400,000 = 1,100,000
    expect(hud.equity).toBeCloseTo(1100000, 1);
    expect(hud.returnPct).toBeCloseTo(10.0, 2);
    // Future -8% crash on 2020-01-03 must NOT appear in maxDrawdownToDatePct
    expect(hud.maxDrawdownToDatePct).toBe(0);
    // Only 2020-01-02 trades visible (2 trades: ^GSPC and ^IXIC), NOT 2020-01-03 or 2020-01-06
    expect(hud.visibleTrades.every((t) => t.date <= '2020-01-02')).toBe(true);
    expect(hud.visibleTrades).toHaveLength(2);
  });

  it('strictly hides future markers and filters by activeSymbol on 1H and 1W timeframes', () => {
    const trades: TradeRecord[] = SAMPLE_SIM.selected.trades;

    // On 2020-01-02 in 1H mode for ^GSPC: only 2020-01-02 trade appears on latest bar of that date
    const m1 = buildVisibleChartMarkers(
      trades,
      '^GSPC',
      '2020-01-02',
      SAMPLE_BARS.slice(0, 2),
      'America/New_York',
      '1H'
    );
    expect(m1).toHaveLength(1);
    expect(m1[0].time).toBe(1577993400);
    expect(m1[0].text).toBe('시드');

    // On 2020-01-03 in 1W mode (2020-01-02 and 2020-01-03 are in the same ISO week): aggregated to 매수×2
    const weeklyBar: ReplayBar[] = [
      { ...SAMPLE_BARS[0], time: 1577975400 },
    ];
    const mw = buildVisibleChartMarkers(
      trades,
      '^GSPC',
      '2020-01-03',
      weeklyBar,
      'America/New_York',
      '1W'
    );
    expect(mw).toHaveLength(1);
    expect(mw[0].text).toBe('매수×2');
  });
});
