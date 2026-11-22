import React, { useEffect, useState } from 'react';
import type {
  CurrencyType,
  FrequencyType,
  SimulateRequest,
  SimulateResponse,
  StrategyParams,
  StrategyType,
  SymbolInfo,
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
  weightPct: number;
}

const STRATEGY_CARDS: Array<{
  id: StrategyType;
  name: string;
  desc: string;
}> = [
  { id: 'dca', name: '정기 적립식 (DCA)', desc: '매 주기 동일 금액 기계적 매수' },
  { id: 'lump_sum', name: '거치식 (Lump Sum)', desc: '총 투입 예정금 시작일 일괄 매수' },
  { id: 'dip_buy', name: '하락 분할매수', desc: '현금 적립 후 고점 대비 하락 시 분할 투입' },
  { id: 'ma_weighted', name: '이평선 가중 분할', desc: '이평선 위 0.5x 저축 · 아래 2.0x 집중' },
];

const MA_WINDOWS = [20, 60, 120, 200];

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
    { symbol: activeSymbol || '^GSPC', weightPct: 100 },
  ]);
  const [customTicker, setCustomTicker] = useState('');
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

  // Sync range inputs when user changes chart date range while not running a simulation
  useEffect(() => {
    if (startDate) setDraftStart(startDate);
  }, [startDate]);

  useEffect(() => {
    if (endDate) setDraftEnd(endDate);
  }, [endDate]);

  if (!open) return null;

  const symbolNameMap = new Map(symbols.map((s) => [s.symbol, s.name]));
  const totalWeightPct = allocations.reduce((acc, a) => acc + (Number.isFinite(a.weightPct) ? a.weightPct : 0), 0);
  const weightValid = Math.abs(totalWeightPct - 100) <= 0.5 && allocations.every((a) => a.weightPct > 0);
  const canRun =
    !loading &&
    allocations.length > 0 &&
    weightValid &&
    draftStart.length === 10 &&
    draftEnd.length === 10 &&
    draftStart < draftEnd &&
    initialCapital + recurringAmount > 0;

  const handleEqualize = () => {
    if (allocations.length === 0) return;
    const base = Math.floor((1000 / allocations.length)) / 10;
    const next = allocations.map((a, idx) => ({
      ...a,
      weightPct:
        idx === allocations.length - 1
          ? Number((100 - base * (allocations.length - 1)).toFixed(1))
          : base,
    }));
    setAllocations(next);
  };

  const handleAddSymbol = (symRaw: string) => {
    const sym = symRaw.trim().toUpperCase();
    if (!sym || allocations.length >= 10) return;
    if (allocations.some((a) => a.symbol === sym)) return;
    const nextCount = allocations.length + 1;
    const even = Number((100 / nextCount).toFixed(1));
    const next = [...allocations, { symbol: sym, weightPct: even }].map((a, idx, arr) => ({
      ...a,
      weightPct:
        idx === arr.length - 1
          ? Number((100 - even * (arr.length - 1)).toFixed(1))
          : even,
    }));
    setAllocations(next);
    setCustomTicker('');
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
  });

  const simCurrency = simulation?.currency ?? currency;

  return (
    <aside className="sim-dock" aria-label="투자 전략 시뮬레이터 패널">
      <div className="sim-dock-header">
        <div className="segmented-group" role="tablist" aria-label="시뮬레이터 뷰 전환">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'setup'}
            className={`seg-btn ${tab === 'setup' ? 'active' : ''}`}
            onClick={() => onChangeTab('setup')}
          >
            전략 설정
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
          <section className="sim-section">
            <div className="sim-section-head">
              <span>포트폴리오 비중</span>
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
                <div key={item.symbol} className="sim-alloc-row">
                  <div className="sim-alloc-label">
                    <strong>{symbolNameMap.get(item.symbol) ?? item.symbol}</strong>
                    <span>{item.symbol}</span>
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

            <div className="sim-quick-add">
              {symbols.slice(0, 4).map((s) => {
                const exists = allocations.some((a) => a.symbol === s.symbol);
                return (
                  <button
                    key={s.symbol}
                    type="button"
                    className={`sim-chip ${exists ? 'added' : ''}`}
                    disabled={exists}
                    onClick={() => handleAddSymbol(s.symbol)}
                  >
                    + {s.name}
                  </button>
                );
              })}
            </div>

            <div className="sim-custom-add">
              <input
                type="text"
                className="sim-text-input"
                placeholder="티커 추가 (AAPL, 005930.KS)"
                value={customTicker}
                onChange={(e) => setCustomTicker(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSymbol(customTicker);
                  }
                }}
              />
              <button
                type="button"
                className="btn sm"
                onClick={() => handleAddSymbol(customTicker)}
              >
                추가
              </button>
            </div>
          </section>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>시뮬레이션 기간</span>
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
          </section>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>투자 자금 · 주기</span>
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
              <span>투자 전략 선택 (4종 자동 비교)</span>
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
                  <span>하락 매수 쿨다운</span>
                  <div className="sim-param-inline">
                    <input
                      type="number"
                      className="sim-num-input sm"
                      min={0}
                      max={60}
                      value={params.dip_cooldown_days}
                      onChange={(e) =>
                        setParams((p) => ({
                          ...p,
                          dip_cooldown_days: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                    />
                    <span className="sim-unit">거래일</span>
                  </div>
                </div>
                <div className="sim-tiers-list">
                  {params.dip_tiers.map((tier, idx) => (
                    <div key={idx} className="sim-tier-row">
                      <span>고점 -{tier.drop_pct}%</span>
                      <span>→ 대기현금 {Math.round(tier.buy_ratio * 100)}% 매수</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {strategy === 'ma_weighted' && (
              <div className="sim-param-box">
                <div className="sim-param-row">
                  <span>이동평균선 기간</span>
                  <div className="sim-ma-pills">
                    {MA_WINDOWS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={`sim-chip ${params.ma_window === w ? 'active' : ''}`}
                        onClick={() => setParams((p) => ({ ...p, ma_window: w }))}
                      >
                        {w}일
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sim-money-grid">
                  <label className="sim-field">
                    <span>이평선 위 배수</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0}
                      max={2}
                      step={0.1}
                      value={params.ma_above_mult}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, ma_above_mult: Number(e.target.value) }))
                      }
                    />
                  </label>
                  <label className="sim-field">
                    <span>이평선 아래 배수</span>
                    <input
                      type="number"
                      className="sim-num-input"
                      min={0.5}
                      max={5}
                      step={0.25}
                      value={params.ma_below_mult}
                      onChange={(e) =>
                        setParams((p) => ({ ...p, ma_below_mult: Number(e.target.value) }))
                      }
                    />
                  </label>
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
                  <span className="hud-date-tag">{liveHud.asOfDate ?? simulation.effective_start_date}</span>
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
                    {liveHud.currentDrawdownPct.toFixed(1)}% / {liveHud.maxDrawdownToDatePct.toFixed(1)}%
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
                    <div className="hud-empty-trades">아직 체결된 매수가 없습니다.</div>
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
                              <span>{tr.symbol}</span>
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
