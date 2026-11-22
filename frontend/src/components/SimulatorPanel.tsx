import React, { useEffect, useState } from 'react';
import {
  apiClient,
  type CurrencyType,
  type DipTier,
  type FrequencyType,
  type RebalanceFreqType,
  type SimulateRequest,
  type SimulateResponse,
  type StrategyParams,
  type StrategyType,
  type SymbolInfo,
  type SymbolSearchResult,
} from '../api/client';
import {
  DEFAULT_STRATEGY_PARAMS,
  formatMoney,
  formatSignedPct,
  tradeReasonColor,
  type LiveHudSnapshot,
} from '../engine/simulationSync';

export interface SimulatorPanelProps {
  open: boolean;
  tab: 'setup' | 'hud';
  symbols: SymbolInfo[];
  activeSymbol: string;
  startDate: string;
  endDate: string;
  minDate: string;
  maxDate: string;
  loading: boolean;
  simulation: SimulateResponse | null;
  liveHud: LiveHudSnapshot | null;
  onChangeTab: (tab: 'setup' | 'hud') => void;
  onRunSimulation: (req: SimulateRequest, mode: 'replay' | 'instant') => void;
  onSelectHoldingSymbol: (symbol: string) => void;
  onOpenEnding: () => void;
  onClearSimulation: () => void;
  onClose: () => void;
}

interface DraftAllocation {
  symbol: string;
  name?: string;
  weightPct: number;
  verifyState?: 'checking' | 'ok' | 'error';
  rangeInfo?: string;
}

const STRATEGY_CARDS: Array<{
  id: StrategyType;
  name: string;
  desc: string;
}> = [
  { id: 'dca', name: '정기 적립식 (DCA)', desc: '매 주기 동일 금액 기계적 매수' },
  { id: 'lump_sum', name: '거치식 (Lump Sum)', desc: '총 투입 예정금 시작일 일괄 매수' },
  { id: 'dip_buy', name: '하락 분할매수', desc: '고점 대비 하락 구간 진입 시 단계별 분할' },
  { id: 'ma_weighted', name: '이평선 가중 분할', desc: '이평선 위 저축 · 아래 집중 + 과매도 투입' },
];

const MA_WINDOWS = [20, 60, 120, 200];

const FEE_PRESETS = [
  { label: '0%', bps: 0 },
  { label: '0.05%', bps: 5 },
  { label: '0.1%', bps: 10 },
  { label: '0.25%', bps: 25 },
];

export const SimulatorPanel: React.FC<SimulatorPanelProps> = ({
  open,
  tab,
  symbols,
  activeSymbol,
  startDate,
  endDate,
  minDate,
  maxDate,
  loading,
  simulation,
  liveHud,
  onChangeTab,
  onRunSimulation,
  onSelectHoldingSymbol,
  onOpenEnding,
  onClearSimulation,
  onClose,
}) => {
  const [allocations, setAllocations] = useState<DraftAllocation[]>([
    { symbol: activeSymbol || '^GSPC', weightPct: 100, verifyState: 'ok' },
  ]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SymbolSearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const [draftStart, setDraftStart] = useState(startDate || '2008-09-01');
  const [draftEnd, setDraftEnd] = useState(endDate || '2015-12-31');
  const [currency, setCurrency] = useState<CurrencyType>('KRW');
  const [initialCapital, setInitialCapital] = useState<number>(10_000_000);
  const [recurringAmount, setRecurringAmount] = useState<number>(1_000_000);
  const [frequency, setFrequency] = useState<FrequencyType>('monthly');
  const [strategy, setStrategy] = useState<StrategyType>('dip_buy');
  const [params, setParams] = useState<StrategyParams>(() => ({
    ...DEFAULT_STRATEGY_PARAMS,
    dip_tiers: DEFAULT_STRATEGY_PARAMS.dip_tiers.map((t) => ({ ...t })),
  }));

  // Advanced fine-grained controls
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(true);
  const [feeBps, setFeeBps] = useState<number>(5);
  const [rebalanceFreq, setRebalanceFreq] = useState<RebalanceFreqType>('none');
  const [cashInterestPct, setCashInterestPct] = useState<number>(3.0);
  const [annualGrowthPct, setAnnualGrowthPct] = useState<number>(0);
  const [enableTakeProfit, setEnableTakeProfit] = useState<boolean>(false);
  const [takeProfitPct, setTakeProfitPct] = useState<number>(50);
  const [takeProfitSellPct, setTakeProfitSellPct] = useState<number>(50);
  const [enableStopLoss, setEnableStopLoss] = useState<boolean>(false);
  const [stopLossPct, setStopLossPct] = useState<number>(25);

  useEffect(() => {
    if (startDate) setDraftStart(startDate);
  }, [startDate]);

  useEffect(() => {
    if (endDate) setDraftEnd(endDate);
  }, [endDate]);

  // Live ticker search autocomplete
  useEffect(() => {
    if (!searchOpen) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      apiClient
        .searchSymbols(searchQuery)
        .then((res) => {
          if (alive) setSearchResults(res);
        })
        .catch(() => {});
    }, 150);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [searchQuery, searchOpen]);

  if (!open) return null;

  const symbolNameMap = new Map(symbols.map((s) => [s.symbol, s.name]));
  const totalWeightPct = allocations.reduce(
    (acc, a) => acc + (Number.isFinite(a.weightPct) ? a.weightPct : 0),
    0
  );
  const hasInvalidTicker = allocations.some((a) => a.verifyState === 'error');
  const weightValid =
    Math.abs(totalWeightPct - 100) <= 0.5 && allocations.every((a) => a.weightPct > 0);
  const canRun =
    !loading &&
    !hasInvalidTicker &&
    allocations.length > 0 &&
    weightValid &&
    draftStart.length === 10 &&
    draftEnd.length === 10 &&
    draftStart < draftEnd &&
    initialCapital + recurringAmount > 0;

  const verifyTickerLive = (sym: string) => {
    apiClient
      .fetchOverview(sym)
      .then((ov) => {
        setAllocations((prev) =>
          prev.map((a) =>
            a.symbol === sym
              ? {
                  ...a,
                  name: a.name || ov.name,
                  verifyState: 'ok',
                  rangeInfo: `${ov.min_date.slice(0, 4)}~${ov.max_date.slice(0, 4)}`,
                }
              : a
          )
        );
      })
      .catch(() => {
        setAllocations((prev) =>
          prev.map((a) =>
            a.symbol === sym
              ? { ...a, verifyState: 'error', rangeInfo: '실데이터 없음' }
              : a
          )
        );
      });
  };

  const handleEqualize = () => {
    if (allocations.length === 0) return;
    const base = Math.floor(1000 / allocations.length) / 10;
    const next = allocations.map((a, idx) => ({
      ...a,
      weightPct:
        idx === allocations.length - 1
          ? Number((100 - base * (allocations.length - 1)).toFixed(1))
          : base,
    }));
    setAllocations(next);
  };

  const handleAddSymbol = (symRaw: string, displayName?: string) => {
    const sym = symRaw.trim().toUpperCase();
    if (!sym || allocations.length >= 10) return;
    if (allocations.some((a) => a.symbol === sym)) {
      setSearchQuery('');
      setSearchOpen(false);
      return;
    }
    const nextCount = allocations.length + 1;
    const even = Number((100 / nextCount).toFixed(1));
    const added: DraftAllocation = {
      symbol: sym,
      name: displayName || symbolNameMap.get(sym),
      weightPct: even,
      verifyState: 'checking',
    };
    const next = [...allocations, added].map((a, idx, arr) => ({
      ...a,
      weightPct:
        idx === arr.length - 1 ? Number((100 - even * (arr.length - 1)).toFixed(1)) : even,
    }));
    setAllocations(next);
    setSearchQuery('');
    setSearchOpen(false);
    verifyTickerLive(sym);
  };

  const handleRemoveSymbol = (sym: string) => {
    if (allocations.length <= 1) return;
    const filtered = allocations.filter((a) => a.symbol !== sym);
    const sum = filtered.reduce((acc, a) => acc + a.weightPct, 0);
    if (sum > 0) {
      setAllocations(
        filtered.map((a, idx) => ({
          ...a,
          weightPct:
            idx === filtered.length - 1
              ? Number(
                  (
                    100 -
                    filtered
                      .slice(0, -1)
                      .reduce((s, item) => s + Number(((item.weightPct / sum) * 100).toFixed(1)), 0)
                  ).toFixed(1)
                )
              : Number(((a.weightPct / sum) * 100).toFixed(1)),
        }))
      );
    } else {
      setAllocations(filtered);
    }
  };

  const handleCurrencyChange = (nextCur: CurrencyType) => {
    if (nextCur === currency) return;
    setCurrency(nextCur);
    if (nextCur === 'USD' && initialCapital === 10_000_000 && recurringAmount === 1_000_000) {
      setInitialCapital(10_000);
      setRecurringAmount(1_000);
    } else if (nextCur === 'KRW' && initialCapital === 10_000 && recurringAmount === 1_000) {
      setInitialCapital(10_000_000);
      setRecurringAmount(1_000_000);
    }
  };

  const applyPreset = (preset: 'standard' | 'sniper' | 'hybrid' | 'pension') => {
    if (preset === 'standard') {
      setStrategy('dca');
      setFeeBps(5);
      setRebalanceFreq('none');
      setCashInterestPct(0);
      setAnnualGrowthPct(0);
      setEnableTakeProfit(false);
      setEnableStopLoss(false);
    } else if (preset === 'sniper') {
      setStrategy('dip_buy');
      setParams((p) => ({
        ...p,
        dip_lookback_days: 252,
        dip_base_buy_ratio: 0,
        dip_cooldown_days: 5,
        dip_tiers: [
          { drop_pct: 5, buy_ratio: 0.2 },
          { drop_pct: 10, buy_ratio: 0.35 },
          { drop_pct: 20, buy_ratio: 0.5 },
          { drop_pct: 30, buy_ratio: 1.0 },
        ],
      }));
      setCashInterestPct(3.5);
      setFeeBps(5);
    } else if (preset === 'hybrid') {
      setStrategy('dip_buy');
      setParams((p) => ({
        ...p,
        dip_lookback_days: 252,
        dip_base_buy_ratio: 0.3,
        dip_cooldown_days: 5,
        dip_tiers: [
          { drop_pct: 7, buy_ratio: 0.3 },
          { drop_pct: 15, buy_ratio: 0.5 },
          { drop_pct: 25, buy_ratio: 1.0 },
        ],
      }));
      setCashInterestPct(3.5);
      setFeeBps(5);
    } else {
      setStrategy('ma_weighted');
      setParams((p) => ({
        ...p,
        ma_window: 120,
        ma_above_mult: 0.6,
        ma_below_mult: 1.8,
        ma_deep_drop_pct: 10,
        ma_deep_cash_deploy_ratio: 0.4,
      }));
      setRebalanceFreq('quarterly');
      setAnnualGrowthPct(5);
      setCashInterestPct(3.0);
      setFeeBps(5);
    }
  };

  const updateDipTier = (idx: number, patch: Partial<DipTier>) => {
    setParams((p) => ({
      ...p,
      dip_tiers: p.dip_tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));
  };

  const addDipTier = () => {
    setParams((p) => {
      const lastDrop = p.dip_tiers[p.dip_tiers.length - 1]?.drop_pct ?? 10;
      return {
        ...p,
        dip_tiers: [
          ...p.dip_tiers,
          { drop_pct: Math.min(80, lastDrop + 10), buy_ratio: 0.5 },
        ],
      };
    });
  };

  const removeDipTier = (idx: number) => {
    setParams((p) =>
      p.dip_tiers.length <= 1
        ? p
        : { ...p, dip_tiers: p.dip_tiers.filter((_, i) => i !== idx) }
    );
  };

  const buildRequest = (): SimulateRequest => ({
    allocations: allocations.map((a) => ({
      symbol: a.symbol,
      weight: Number((a.weightPct / 100).toFixed(6)),
    })),
    start_date: draftStart,
    end_date: draftEnd,
    currency,
    initial_capital: Math.max(0, Number(initialCapital) || 0),
    recurring_amount: Math.max(0, Number(recurringAmount) || 0),
    frequency,
    strategy,
    strategy_params: params,
    fee_bps: feeBps,
    rebalance_freq: rebalanceFreq,
    cash_interest_annual_pct: cashInterestPct,
    annual_contribution_growth_pct: annualGrowthPct,
    take_profit_pct: enableTakeProfit ? takeProfitPct : null,
    take_profit_sell_ratio: takeProfitSellPct / 100,
    stop_loss_pct: enableStopLoss ? stopLossPct : null,
  });

  const simCurrency = simulation?.currency ?? currency;

  return (
    <aside className="sim-dock sim-dock-wide" aria-label="투자 전략 시뮬레이터 패널">
      <div className="sim-dock-header">
        <div className="segmented-group" role="tablist" aria-label="시뮬레이터 뷰 전환">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'setup'}
            className={`seg-btn ${tab === 'setup' ? 'active' : ''}`}
            onClick={() => onChangeTab('setup')}
          >
            전략 상세 설정
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hud'}
            className={`seg-btn ${tab === 'hud' ? 'active' : ''}`}
            onClick={() => onChangeTab('hud')}
          >
            실시간 HUD
            {simulation && <span className="sim-live-dot" />}
          </button>
        </div>
        <button type="button" className="btn sm icon-only" onClick={onClose} title="패널 접기">
          ✕
        </button>
      </div>

      {tab === 'setup' ? (
        <div className="sim-dock-body">
          <div className="sim-preset-strip">
            <button type="button" className="sim-chip" onClick={() => applyPreset('standard')}>
              표준 적립
            </button>
            <button type="button" className="sim-chip" onClick={() => applyPreset('sniper')}>
              🎯 폭락 스나이퍼
            </button>
            <button type="button" className="sim-chip" onClick={() => applyPreset('hybrid')}>
              ⚡ 하이브리드 30/70
            </button>
            <button type="button" className="sim-chip" onClick={() => applyPreset('pension')}>
              🏛️ 연금 리밸런싱
            </button>
          </div>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>포트폴리오 종목 & 비중 (실데이터 반영)</span>
              <div className="sim-head-actions">
                <span className={`sim-weight-badge ${weightValid ? 'ok' : 'bad'}`}>
                  합계 {totalWeightPct.toFixed(1)}%
                </span>
                <button type="button" className="btn sm" onClick={handleEqualize}>
                  균등
                </button>
              </div>
            </div>

            <div className="sim-alloc-list">
              {allocations.map((item) => (
                <div
                  key={item.symbol}
                  className={`sim-alloc-row ${item.verifyState === 'error' ? 'invalid' : ''}`}
                >
                  <div className="sim-alloc-label">
                    <strong>{item.name ?? symbolNameMap.get(item.symbol) ?? item.symbol}</strong>
                    <span className="sim-alloc-sub">
                      {item.symbol}
                      {item.verifyState === 'checking' && (
                        <em className="verify-tag checking"> · 확인중</em>
                      )}
                      {item.verifyState === 'ok' && item.rangeInfo && (
                        <em className="verify-tag ok"> · ✓ {item.rangeInfo}</em>
                      )}
                      {item.verifyState === 'error' && (
                        <em className="verify-tag bad"> · ✕ 티커 오류</em>
                      )}
                    </span>
                  </div>
                  <div className="sim-alloc-controls">
                    <input
                      type="number"
                      className="sim-num-input sm"
                      min={1}
                      max={100}
                      step={5}
                      value={item.weightPct}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setAllocations((prev) =>
                          prev.map((a) => (a.symbol === item.symbol ? { ...a, weightPct: val } : a))
                        );
                      }}
                    />
                    <span className="sim-unit">%</span>
                    {allocations.length > 1 && (
                      <button
                        type="button"
                        className="sim-remove-btn"
                        onClick={() => handleRemoveSymbol(item.symbol)}
                        title="종목 제거"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="sim-search-wrap">
              <div className="sim-custom-add">
                <input
                  type="text"
                  className="sim-text-input"
                  placeholder="종목명·티커 검색 (삼성전자, 엔비디아, SCHD, TQQQ...)"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (searchResults.length > 0 && searchQuery.trim()) {
                        handleAddSymbol(searchResults[0].symbol, searchResults[0].name);
                      } else {
                        handleAddSymbol(searchQuery);
                      }
                    } else if (e.key === 'Escape') {
                      setSearchOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    if (searchResults.length > 0 && searchQuery.trim() && !/^[A-Za-z0-9.^_-]+$/.test(searchQuery.trim())) {
                      handleAddSymbol(searchResults[0].symbol, searchResults[0].name);
                    } else {
                      handleAddSymbol(searchQuery);
                    }
                  }}
                >
                  추가
                </button>
              </div>

              {searchOpen && searchResults.length > 0 && (
                <div className="sim-search-dropdown">
                  {searchResults.map((res) => {
                    const added = allocations.some((a) => a.symbol === res.symbol);
                    return (
                      <button
                        key={res.symbol}
                        type="button"
                        className={`sim-search-item ${added ? 'added' : ''}`}
                        disabled={added}
                        onClick={() => handleAddSymbol(res.symbol, res.name)}
                      >
                        <div className="sim-search-left">
                          <strong>{res.name}</strong>
                          <span>{res.symbol}</span>
                        </div>
                        <span className="sim-search-cat">{res.category}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="sim-search-close"
                    onClick={() => setSearchOpen(false)}
                  >
                    검색 목록 닫기
                  </button>
                </div>
              )}
            </div>

            <div className="sim-quick-add">
              {[
                { symbol: '^GSPC', name: 'S&P 500' },
                { symbol: '^NDX', name: 'NASDAQ 100' },
                { symbol: '^KS11', name: 'KOSPI' },
                { symbol: 'NVDA', name: '엔비디아' },
                { symbol: '005930.KS', name: '삼성전자' },
                { symbol: 'SCHD', name: 'SCHD' },
                { symbol: 'TLT', name: '미국채 TLT' },
                { symbol: 'GLD', name: '금 GLD' },
              ].map((s) => {
                const exists = allocations.some((a) => a.symbol === s.symbol);
                return (
                  <button
                    key={s.symbol}
                    type="button"
                    className={`sim-chip ${exists ? 'added' : ''}`}
                    disabled={exists}
                    onClick={() => handleAddSymbol(s.symbol, s.name)}
                  >
                    + {s.name}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>기간 · 투자 자금 · 적립 주기</span>
              <div className="segmented-group">
                <button
                  type="button"
                  className={`seg-btn ${currency === 'KRW' ? 'active' : ''}`}
                  onClick={() => handleCurrencyChange('KRW')}
                >
                  ₩ KRW
                </button>
                <button
                  type="button"
                  className={`seg-btn ${currency === 'USD' ? 'active' : ''}`}
                  onClick={() => handleCurrencyChange('USD')}
                >
                  $ USD
                </button>
              </div>
            </div>

            <div className="sim-date-grid">
              <label className="sim-field">
                <span>시작일</span>
                <input
                  type="date"
                  className="sim-date-input"
                  value={draftStart}
                  min={minDate || undefined}
                  max={maxDate || undefined}
                  onChange={(e) => setDraftStart(e.target.value)}
                />
              </label>
              <label className="sim-field">
                <span>종료일</span>
                <input
                  type="date"
                  className="sim-date-input"
                  value={draftEnd}
                  min={minDate || undefined}
                  max={maxDate || undefined}
                  onChange={(e) => setDraftEnd(e.target.value)}
                />
              </label>
            </div>

            <div className="sim-money-grid">
              <label className="sim-field">
                <span>초기 시드 ({currency === 'KRW' ? '₩' : '$'})</span>
                <input
                  type="number"
                  className="sim-num-input"
                  min={0}
                  step={currency === 'KRW' ? 1_000_000 : 1_000}
                  value={initialCapital}
                  onChange={(e) => setInitialCapital(Number(e.target.value))}
                />
              </label>
              <label className="sim-field">
                <span>정기 투입금 ({currency === 'KRW' ? '₩' : '$'})</span>
                <input
                  type="number"
                  className="sim-num-input"
                  min={0}
                  step={currency === 'KRW' ? 100_000 : 100}
                  value={recurringAmount}
                  onChange={(e) => setRecurringAmount(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="sim-freq-row">
              {(['monthly', 'weekly', 'daily'] as FrequencyType[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`sim-pill-btn ${frequency === f ? 'active' : ''}`}
                  onClick={() => setFrequency(f)}
                >
                  {f === 'monthly' ? '매월 적립' : f === 'weekly' ? '매주 적립' : '매일 적립'}
                </button>
              ))}
            </div>
          </section>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>투자 전략 선택 & 세부 규칙 튜닝</span>
            </div>
            <div className="sim-strategy-grid">
              {STRATEGY_CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className={`sim-strategy-card ${strategy === card.id ? 'active' : ''}`}
                  onClick={() => setStrategy(card.id)}
                >
                  <strong>{card.name}</strong>
                  <span>{card.desc}</span>
                </button>
              ))}
            </div>

            {strategy === 'dip_buy' && (
              <div className="sim-param-box">
                <div className="sim-param-row">
                  <span>고점 기준</span>
                  <div className="sim-ma-pills">
                    {[
                      { label: '전고점', val: null },
                      { label: '52주', val: 252 },
                      { label: '60일', val: 60 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        className={`sim-chip ${(params.dip_lookback_days ?? null) === opt.val ? 'active' : ''}`}
                        onClick={() => setParams((p) => ({ ...p, dip_lookback_days: opt.val }))}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sim-money-grid">
                  <label className="sim-field">
                    <span>기본 즉시적립 ({Math.round((params.dip_base_buy_ratio ?? 0) * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      step={5}
                      value={Math.round((params.dip_base_buy_ratio ?? 0) * 100)}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          dip_base_buy_ratio: Number(e.target.value) / 100,
                        }))
                      }
                    />
                  </label>
                  <label className="sim-field">
                    <span>재매수 쿨다운 (거래일)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={120}
                      value={params.dip_cooldown_days}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          dip_cooldown_days: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                    />
                  </label>
                </div>

                <div className="sim-param-row">
                  <span>하락 구간별 대기현금 투입 (직접 수정)</span>
                  <button type="button" className="btn sm" onClick={addDipTier}>
                    + 단계 추가
                  </button>
                </div>
                <div className="sim-tiers-editor">
                  {params.dip_tiers.map((tier, idx) => (
                    <div key={idx} className="sim-tier-edit-row">
                      <span>고점 -</span>
                      <input
                        type="number"
                        className="sim-num-input xs"
                        min={1}
                        max={90}
                        step={1}
                        value={tier.drop_pct}
                        onChange={(e) =>
                          updateDipTier(idx, { drop_pct: Math.max(1, Number(e.target.value) || 1) })
                        }
                      />
                      <span>% → 현금</span>
                      <input
                        type="number"
                        className="sim-num-input xs"
                        min={5}
                        max={100}
                        step={5}
                        value={Math.round(tier.buy_ratio * 100)}
                        onChange={(e) =>
                          updateDipTier(idx, {
                            buy_ratio: Math.min(1, Math.max(0.05, (Number(e.target.value) || 5) / 100)),
                          })
                        }
                      />
                      <span>%</span>
                      {params.dip_tiers.length > 1 && (
                        <button
                          type="button"
                          className="sim-remove-btn"
                          onClick={() => removeDipTier(idx)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {strategy === 'ma_weighted' && (
              <div className="sim-param-box">
                <div className="sim-param-row">
                  <span>이동평균선 (일)</span>
                  <div className="sim-ma-pills">
                    {MA_WINDOWS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={`sim-chip ${params.ma_window === w ? 'active' : ''}`}
                        onClick={() => setParams((p) => ({ ...p, ma_window: w }))}
                      >
                        {w}
                      </button>
                    ))}
                    <input
                      type="number"
                      className="sim-num-input xs"
                      min={5}
                      max={500}
                      value={params.ma_window}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          ma_window: Math.max(2, Math.min(500, Number(e.target.value) || 120)),
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="sim-money-grid">
                  <label className="sim-field">
                    <span>이평선 위 배수 (×)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={3}
                      step={0.1}
                      value={params.ma_above_mult}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, ma_above_mult: Number(e.target.value) }))
                      }
                    />
                  </label>
                  <label className="sim-field">
                    <span>이평선 아래 배수 (×)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0.5}
                      max={6}
                      step={0.2}
                      value={params.ma_below_mult}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, ma_below_mult: Number(e.target.value) }))
                      }
                    />
                  </label>
                </div>
                <div className="sim-money-grid">
                  <label className="sim-field">
                    <span>과매도 기준 (이평선 -%)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={2}
                      max={50}
                      value={params.ma_deep_drop_pct ?? 10}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, ma_deep_drop_pct: Number(e.target.value) }))
                      }
                    />
                  </label>
                  <label className="sim-field">
                    <span>과매도 시 현금 추가투입 (%)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={100}
                      step={10}
                      value={Math.round((params.ma_deep_cash_deploy_ratio ?? 0) * 100)}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          ma_deep_cash_deploy_ratio: Math.min(
                            1,
                            Math.max(0, (Number(e.target.value) || 0) / 100)
                          ),
                        }))
                      }
                    />
                  </label>
                </div>
              </div>
            )}
          </section>

          <section className="sim-section">
            <button
              type="button"
              className="sim-accordion-toggle"
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <span>⚙ 고급 운용 설정 (수수료 · 리밸런싱 · CMA 이자 · 익절/손절)</span>
              <span>{advancedOpen ? '▲' : '▼'}</span>
            </button>

            {advancedOpen && (
              <div className="sim-param-box">
                <div className="sim-param-row">
                  <span>매매 수수료·슬리피지</span>
                  <div className="sim-ma-pills">
                    {FEE_PRESETS.map((fp) => (
                      <button
                        key={fp.bps}
                        type="button"
                        className={`sim-chip ${feeBps === fp.bps ? 'active' : ''}`}
                        onClick={() => setFeeBps(fp.bps)}
                      >
                        {fp.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sim-param-row">
                  <span>정기 리밸런싱</span>
                  <div className="sim-ma-pills">
                    {(
                      [
                        ['none', '안함'],
                        ['monthly', '매월'],
                        ['quarterly', '분기'],
                        ['yearly', '매년'],
                      ] as Array<[RebalanceFreqType, string]>
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        className={`sim-chip ${rebalanceFreq === val ? 'active' : ''}`}
                        onClick={() => setRebalanceFreq(val)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="sim-money-grid">
                  <label className="sim-field">
                    <span>대기현금 CMA 연이율 (%)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={15}
                      step={0.5}
                      value={cashInterestPct}
                      onChange={(e) => setCashInterestPct(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </label>
                  <label className="sim-field">
                    <span>매년 적립금 증액률 (%)</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={30}
                      step={1}
                      value={annualGrowthPct}
                      onChange={(e) => setAnnualGrowthPct(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </label>
                </div>

                <div className="sim-rule-toggle-row">
                  <label className="sim-checkbox">
                    <input
                      type="checkbox"
                      checked={enableTakeProfit}
                      onChange={(e) => setEnableTakeProfit(e.target.checked)}
                    />
                    <span>익절</span>
                  </label>
                  <input
                    type="number"
                    className="sim-num-input xs"
                    disabled={!enableTakeProfit}
                    min={5}
                    max={1000}
                    value={takeProfitPct}
                    onChange={(e) => setTakeProfitPct(Number(e.target.value))}
                  />
                  <span>% 도달 시</span>
                  <input
                    type="number"
                    className="sim-num-input xs"
                    disabled={!enableTakeProfit}
                    min={10}
                    max={100}
                    step={10}
                    value={takeProfitSellPct}
                    onChange={(e) => setTakeProfitSellPct(Number(e.target.value))}
                  />
                  <span>% 매도</span>
                </div>

                <div className="sim-rule-toggle-row">
                  <label className="sim-checkbox">
                    <input
                      type="checkbox"
                      checked={enableStopLoss}
                      onChange={(e) => setEnableStopLoss(e.target.checked)}
                    />
                    <span>손절</span>
                  </label>
                  <span>원금 대비 -</span>
                  <input
                    type="number"
                    className="sim-num-input xs"
                    disabled={!enableStopLoss}
                    min={5}
                    max={90}
                    value={stopLossPct}
                    onChange={(e) => setStopLossPct(Number(e.target.value))}
                  />
                  <span>% 시 전량 현금화</span>
                </div>
              </div>
            )}
          </section>

          <div className="sim-cta-stack">
            <button
              type="button"
              className="btn primary sim-cta-btn"
              disabled={!canRun}
              onClick={() => onRunSimulation(buildRequest(), 'replay')}
            >
              {loading ? '계산 중...' : '▶ 시뮬레이션 리플레이 시작'}
            </button>
            <button
              type="button"
              className="btn sim-cta-btn"
              disabled={!canRun}
              onClick={() => onRunSimulation(buildRequest(), 'instant')}
            >
              ⚡ 결말 & 4종 비교 바로 보기
            </button>
          </div>
        </div>
      ) : (
        <div className="sim-dock-body">
          {!simulation || !liveHud ? (
            <div className="sim-empty-hud">
              <p>아직 실행된 시뮬레이션이 없습니다.</p>
              <button type="button" className="btn primary" onClick={() => onChangeTab('setup')}>
                전략 설정으로 이동
              </button>
            </div>
          ) : (
            <>
              <div className="hud-hero-card">
                <div className="hud-hero-top">
                  <span className="hud-strategy-pill">
                    {simulation.selected.summary.strategy_label}
                  </span>
                  <span className="hud-date-tag">
                    {liveHud.asOfDate ?? simulation.effective_start_date}
                  </span>
                </div>
                <div className="hud-equity-val">
                  {liveHud.started
                    ? formatMoney(liveHud.equity, simCurrency)
                    : '시뮬레이션 시작 대기'}
                </div>
                <div className="hud-profit-row">
                  <span className={liveHud.netProfit >= 0 ? 'up' : 'down'}>
                    {liveHud.netProfit >= 0 ? '+' : ''}
                    {formatMoney(liveHud.netProfit, simCurrency)} ({formatSignedPct(liveHud.returnPct)})
                  </span>
                </div>
                <div className="hud-sub-grid">
                  <div>
                    <span className="hud-sub-label">누적 원금</span>
                    <strong>{formatMoney(liveHud.deposited, simCurrency, true)}</strong>
                  </div>
                  <div>
                    <span className="hud-sub-label">대기 현금</span>
                    <strong>{formatMoney(liveHud.cash, simCurrency, true)}</strong>
                  </div>
                </div>
              </div>

              <div className="hud-mdd-card">
                <div className="hud-mdd-head">
                  <span>현재 낙폭 / 누적 MDD</span>
                  <strong className="down">
                    {liveHud.currentDrawdownPct.toFixed(1)}% /{' '}
                    {liveHud.maxDrawdownToDatePct.toFixed(1)}%
                  </strong>
                </div>
                <div className="hud-mdd-track">
                  <div
                    className="hud-mdd-fill"
                    style={{
                      width: `${Math.min(100, Math.abs(liveHud.maxDrawdownToDatePct) * 1.4)}%`,
                    }}
                  />
                </div>
              </div>

              <section className="sim-section">
                <div className="sim-section-head">
                  <span>보유 종목 (클릭 시 차트 전환)</span>
                </div>
                <div className="hud-holdings-list">
                  {simulation.allocations.map((alloc) => {
                    const h = liveHud.holdings.find((item) => item.symbol === alloc.symbol);
                    const isViewing = alloc.symbol === activeSymbol;
                    return (
                      <button
                        key={alloc.symbol}
                        type="button"
                        className={`hud-holding-row ${isViewing ? 'active' : ''}`}
                        onClick={() => onSelectHoldingSymbol(alloc.symbol)}
                      >
                        <div className="hud-holding-left">
                          <strong>{alloc.name}</strong>
                          <span>
                            {alloc.symbol} · {Math.round(alloc.weight * 100)}%
                          </span>
                        </div>
                        <div className="hud-holding-right">
                          <strong>{formatMoney(h?.value ?? 0, simCurrency, true)}</strong>
                          <span className={(h?.return_pct ?? 0) >= 0 ? 'up' : 'down'}>
                            {formatSignedPct(h?.return_pct ?? 0)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="sim-section hud-trades-section">
                <div className="sim-section-head">
                  <span>체결 기록 (현재 시점까지 {liveHud.visibleTrades.length}건)</span>
                </div>
                <div className="hud-trades-list">
                  {liveHud.visibleTrades.length === 0 ? (
                    <div className="hud-empty-trades">아직 체결된 주문이 없습니다.</div>
                  ) : (
                    liveHud.visibleTrades
                      .slice(-15)
                      .reverse()
                      .map((tr, idx) => (
                        <div key={`${tr.date}-${tr.symbol}-${idx}`} className="hud-trade-item">
                          <span
                            className="hud-trade-dot"
                            style={{ backgroundColor: tradeReasonColor(tr.reason) }}
                          />
                          <div className="hud-trade-main">
                            <div className="hud-trade-top">
                              <strong>{tr.date}</strong>
                              <span>
                                {tr.symbol} · {tr.side === 'sell' ? '매도' : '매수'}
                              </span>
                            </div>
                            <div className="hud-trade-sub">{tr.reason_label}</div>
                          </div>
                          <div className="hud-trade-amt">
                            {formatMoney(tr.amount, simCurrency, true)}
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </section>

              <div className="sim-cta-stack">
                <button type="button" className="btn primary sim-cta-btn" onClick={onOpenEnding}>
                  🏆 결말 & 4종 전략 비교 보기
                </button>
                <button type="button" className="btn sim-cta-btn" onClick={onClearSimulation}>
                  시뮬레이션 초기화
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
