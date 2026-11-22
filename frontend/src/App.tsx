import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiClient,
  ApiClientError,
  type DailyBar,
  type MarketEvent,
  type OverviewResponse,
  type ReplayBarsResponse,
  type SimulateRequest,
  type SimulateResponse,
  type SymbolInfo,
} from './api/client';
import { EndingModal } from './components/EndingModal';
import { GameModePanel } from './components/GameModePanel';
import { MainReplayChart, type MainReplayChartHandle } from './components/MainReplayChart';
import { NewsTickerBar } from './components/NewsTickerBar';
import { OverviewMinimap } from './components/OverviewMinimap';
import { PlaybackBar } from './components/PlaybackBar';
import { SimulatorPanel } from './components/SimulatorPanel';
import { TopBar } from './components/TopBar';
import { UploadModal } from './components/UploadModal';
import {
  advanceManualGameDate,
  buildManualChartMarkers,
  createManualGame,
  executeManualBuy,
  executeManualSell,
  finalizePlayerBattle,
  type GameScenario,
  type ManualGameState,
  type PlayerBattleResult,
} from './engine/manualGameEngine';
import { ReplayEngine } from './engine/replayEngine';
import {
  DEFAULT_STRATEGY_PARAMS,
  buildVisibleChartMarkers,
  computeLiveHudSnapshot,
  formatMoney,
} from './engine/simulationSync';
import { TimeframeStream, buildTimeframeBars } from './engine/timeframe';
import type { ReplayBar, ReplaySnapshot, Timeframe } from './engine/types';

export function epochToDateStr(epochSec: number, timezone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(epochSec * 1000));
}

export function resolveDefaultStartDate(ov: OverviewResponse): string {
  return ov.min_date <= '2008-09-01' && ov.max_date >= '2008-09-01'
    ? '2008-09-01'
    : ov.bars[Math.max(0, Math.floor(ov.bars.length * 0.7))]?.time || ov.min_date;
}

/**
 * Builds the historical daily prefix strictly before the first hourly replay bar.
 * Kept exported for backwards-compatible unit tests and 1H prefix checks.
 */
export function buildHistoricalPrefix(
  overviewBars: DailyBar[],
  replayBars: ReplayBar[],
  timezone: string
): ReplayBar[] {
  if (overviewBars.length === 0 || replayBars.length === 0) {
    return [];
  }
  const combined = buildTimeframeBars(overviewBars, replayBars, '1H', timezone);
  return combined.slice(0, Math.max(0, combined.length - replayBars.length));
}

export interface RequestGuard {
  next: () => number;
  current: () => number;
  isCurrent: (id: number) => boolean;
}

/** Monotonic request ID tracker used to discard stale async symbol/range/page responses. */
export function createRequestGuard(): RequestGuard {
  let latestId = 0;
  return {
    next: () => {
      latestId += 1;
      return latestId;
    },
    current: () => latestId,
    isCurrent: (id: number) => id === latestId,
  };
}

/** Fetches replay bars for a date range and commits state only after resolution while current. */
export async function runAtomicRangeLoad(
  params: { symbol: string; start: string; end: string; autoStart: boolean },
  deps: {
    guard: RequestGuard;
    fetchReplayBars: typeof apiClient.fetchReplayBars;
    setLoading: (loading: boolean) => void;
    onCommit: (res: ReplayBarsResponse) => void;
    onError: (err: unknown) => void;
  }
): Promise<boolean> {
  const reqId = deps.guard.next();
  deps.setLoading(true);
  try {
    const res = await deps.fetchReplayBars({
      symbol: params.symbol,
      start: params.start,
      end: params.end,
      contextDays: 60,
      limitBars: 1500,
    });
    if (!deps.guard.isCurrent(reqId)) return false;
    deps.onCommit(res);
    return true;
  } catch (err) {
    if (!deps.guard.isCurrent(reqId)) return false;
    deps.onError(err);
    return false;
  } finally {
    if (deps.guard.isCurrent(reqId)) {
      deps.setLoading(false);
    }
  }
}

/** Fetches overview and initial replay bars before committing symbol state, rolling back on failure. */
export async function runAtomicSymbolLoad(
  symbol: string,
  deps: {
    guard: RequestGuard;
    fetchOverview: typeof apiClient.fetchOverview;
    fetchReplayBars: typeof apiClient.fetchReplayBars;
    setLoading: (loading: boolean) => void;
    onStart: (symbol: string) => void;
    onCommit: (
      ov: OverviewResponse,
      start: string,
      end: string,
      res: ReplayBarsResponse
    ) => void;
    onRollback: (err: unknown) => void;
  }
): Promise<boolean> {
  const reqId = deps.guard.next();
  deps.setLoading(true);
  deps.onStart(symbol);
  try {
    const ov = await deps.fetchOverview(symbol);
    if (!deps.guard.isCurrent(reqId)) return false;
    const defaultStart = resolveDefaultStartDate(ov);
    const defaultEnd = ov.max_date;
    const res = await deps.fetchReplayBars({
      symbol: ov.symbol,
      start: defaultStart,
      end: defaultEnd,
      contextDays: 60,
      limitBars: 1500,
    });
    if (!deps.guard.isCurrent(reqId)) return false;
    deps.onCommit(ov, defaultStart, defaultEnd, res);
    return true;
  } catch (err) {
    if (!deps.guard.isCurrent(reqId)) return false;
    deps.onRollback(err);
    return false;
  } finally {
    if (deps.guard.isCurrent(reqId)) {
      deps.setLoading(false);
    }
  }
}

export const App: React.FC = () => {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [activeSymbol, setActiveSymbol] = useState<string>('^GSPC');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [referenceClose, setReferenceClose] = useState<number | null>(null);
  const [timeframe, setTimeframe] = useState<Timeframe>('1H');
  const [chartMode, setChartMode] = useState<'candlestick' | 'line'>('candlestick');
  const [autoPlayOnClick, setAutoPlayOnClick] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [uploadOpen, setUploadOpen] = useState<boolean>(false);
  const [rightDock, setRightDock] = useState<'none' | 'simulator' | 'game'>('none');
  const [simTab, setSimTab] = useState<'setup' | 'hud'>('setup');
  const [simLoading, setSimLoading] = useState<boolean>(false);
  const [simulation, setSimulation] = useState<SimulateResponse | null>(null);
  const [game, setGame] = useState<ManualGameState | null>(null);
  const [playerBattle, setPlayerBattle] = useState<PlayerBattleResult | null>(null);
  const [endingOpen, setEndingOpen] = useState<boolean>(false);
  const [newsOpen, setNewsOpen] = useState<boolean>(true);
  const [marketEvents, setMarketEvents] = useState<MarketEvent[]>([]);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [snapshot, setSnapshot] = useState<ReplaySnapshot>({
    status: 'idle',
    speedHoursPerSec: 6,
    currentIndex: 0,
    replayStartIndex: 0,
    totalLoaded: 0,
    hasMore: false,
    currentBar: null,
    liveBar: null,
    liveTimeSec: null,
    progressRatio: 0,
  });

  const [engine] = useState<ReplayEngine>(() => new ReplayEngine());
  const chartRef = useRef<MainReplayChartHandle | null>(null);
  const requestGuardRef = useRef<RequestGuard>(createRequestGuard());
  const overviewRef = useRef<OverviewResponse | null>(null);
  const simulationRef = useRef<SimulateResponse | null>(null);
  const gameRef = useRef<ManualGameState | null>(null);
  const lastGameTickKeyRef = useRef<string>('');
  const lastScenarioRef = useRef<GameScenario | null>(null);
  const timeframeRef = useRef<Timeframe>('1H');
  const tfStreamRef = useRef<TimeframeStream>(new TimeframeStream('1H', 'America/New_York'));
  const nextCursorRef = useRef<string | null>(null);
  const rangeRef = useRef({ symbol: '^GSPC', start: '', end: '' });
  const playbackEpochRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const syncVisibleToChart = useCallback(
    (focusRecentCount?: number, tfOverride?: Timeframe, ovOverride?: OverviewResponse | null) => {
      const activeOv = ovOverride ?? overviewRef.current;
      const activeTf = tfOverride ?? timeframeRef.current;
      const tz = activeOv?.timezone ?? 'America/New_York';
      tfStreamRef.current.configure(activeTf, tz);
      const visible = engine.getVisibleBars();
      const aggregated = tfStreamRef.current.reset(activeOv?.bars ?? [], visible);
      chartRef.current?.setBars(
        aggregated,
        focusRecentCount !== undefined ? { focusRecentCount } : undefined
      );
    },
    [engine]
  );

  const handleChangeTimeframe = useCallback(
    (nextTf: Timeframe) => {
      timeframeRef.current = nextTf;
      setTimeframe(nextTf);
      const focusBars = nextTf === '1W' ? 104 : nextTf === '1D' ? 120 : 96;
      syncVisibleToChart(focusBars, nextTf);
    },
    [syncVisibleToChart]
  );

  const commitReplayBars = useCallback(
    (
      symbol: string,
      start: string,
      end: string,
      res: ReplayBarsResponse,
      autoStart: boolean,
      ovOverride?: OverviewResponse
    ) => {
      const activeOv = ovOverride ?? overviewRef.current;
      rangeRef.current = { symbol, start, end };
      nextCursorRef.current = res.next_cursor;
      playbackEpochRef.current += 1;
      engine.load(res.bars, res.has_more);
      const visible = engine.getVisibleBars();
      setActiveSymbol(symbol);
      setStartDate(start);
      setEndDate(end);
      setReferenceClose(visible.length > 0 ? visible[visible.length - 1].close : null);
      syncVisibleToChart(96, timeframeRef.current, activeOv);
      if (autoStart) {
        engine.play();
      }
    },
    [engine, syncVisibleToChart]
  );

  const loadReplayRange = useCallback(
    async (symbol: string, start: string, end: string, autoStart: boolean) => {
      await runAtomicRangeLoad(
        { symbol, start, end, autoStart },
        {
          guard: requestGuardRef.current,
          fetchReplayBars: apiClient.fetchReplayBars,
          setLoading,
          onCommit: (res) => commitReplayBars(symbol, start, end, res, autoStart),
          onError: (err) => {
            showToast(
              err instanceof ApiClientError
                ? err.message
                : '리플레이 데이터를 불러오지 못했습니다.',
              true
            );
          },
        }
      );
    },
    [commitReplayBars, showToast]
  );

  const loadSymbol = useCallback(
    async (symbol: string) => {
      await runAtomicSymbolLoad(symbol, {
        guard: requestGuardRef.current,
        fetchOverview: apiClient.fetchOverview,
        fetchReplayBars: apiClient.fetchReplayBars,
        setLoading,
        onStart: (sym) => {
          setActiveSymbol(sym);
          engine.pause();
        },
        onCommit: (ov, start, end, res) => {
          overviewRef.current = ov;
          setOverview(ov);
          if (ov.notice) showToast(ov.notice);
          commitReplayBars(ov.symbol, start, end, res, false, ov);
        },
        onRollback: (err) => {
          setActiveSymbol((prev) => overviewRef.current?.symbol ?? prev);
          showToast(
            err instanceof ApiClientError ? err.message : '심볼을 불러오지 못했습니다.',
            true
          );
        },
      });
    },
    [commitReplayBars, engine, showToast]
  );

  useEffect(() => {
    engine.setHooks({
      onBarUpdate: (formingBar: ReplayBar) => {
        const agg = tfStreamRef.current.previewFormingBar(formingBar);
        chartRef.current?.updateBar(agg);
      },
      onBarClose: (closedBar: ReplayBar) => {
        const agg = tfStreamRef.current.commitClosedBar(closedBar);
        chartRef.current?.updateBar(agg);
      },
      onRangeEnd: (lastBar: ReplayBar) => {
        if (gameRef.current) {
          const tz = overviewRef.current?.timezone ?? 'America/New_York';
          const endDateStr = epochToDateStr(lastBar.time, tz);
          const result = finalizePlayerBattle(gameRef.current, endDateStr, lastBar.close);
          setPlayerBattle(result);
          setEndingOpen(true);
          showToast('블라인드 대결이 종료되어 5자 통합 성적표를 열었습니다!');
        } else if (simulationRef.current) {
          setPlayerBattle(null);
          setEndingOpen(true);
          showToast('시뮬레이션 리플레이가 종료되어 결말 성적표를 열었습니다.');
        } else {
          showToast('선택한 구간의 리플레이가 종료되었습니다.');
        }
      },
      onNeedMoreBars: async () => {
        const cursor = nextCursorRef.current;
        if (!cursor) return;
        const reqId = requestGuardRef.current.current();
        const epoch = playbackEpochRef.current;
        const { symbol, start, end } = rangeRef.current;
        try {
          const next = await apiClient.fetchReplayBars({
            symbol,
            start,
            end,
            cursor,
            limitBars: 1500,
          });
          if (!requestGuardRef.current.isCurrent(reqId) || playbackEpochRef.current !== epoch) {
            return;
          }
          nextCursorRef.current = next.next_cursor;
          engine.appendBars(next.bars, next.has_more);
        } catch {
          if (!requestGuardRef.current.isCurrent(reqId) || playbackEpochRef.current !== epoch) {
            return;
          }
          engine.failPrefetch();
          showToast('다음 구간 데이터를 불러오지 못했습니다.', true);
        }
      },
      onStateChange: (snap) => setSnapshot(snap),
    });
  }, [engine, showToast]);

  // 60fps animation loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const frame = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      engine.tick(dt);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

  // Keyboard shortcuts: Space (play/pause), Left/Right (step), B/S (game manual buy/sell)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        engine.togglePlay();
      } else if (e.code === 'ArrowRight') {
        engine.stepForward();
      } else if (e.code === 'ArrowLeft') {
        engine.stepBackward();
        syncVisibleToChart();
      } else if (gameRef.current && (e.code === 'KeyB' || e.code === 'KeyS')) {
        e.preventDefault();
        const snap = engine.getSnapshot();
        const bar = snap.liveBar ?? snap.currentBar;
        const timeSec = snap.liveTimeSec ?? bar?.time ?? null;
        if (!bar || timeSec === null) return;
        const tz = overviewRef.current?.timezone ?? 'America/New_York';
        const dStr = epochToDateStr(timeSec, tz);
        const ratio = e.shiftKey ? 1.0 : 0.5;
        setGame((prev) => {
          if (!prev) return prev;
          const next =
            e.code === 'KeyB'
              ? executeManualBuy(prev, ratio, timeSec, dStr, bar.close)
              : executeManualSell(prev, ratio, timeSec, dStr, bar.close);
          gameRef.current = next;
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, syncVisibleToChart]);

  // Fetch curated historical market events whenever market changes
  useEffect(() => {
    let active = true;
    const market = overview?.market;
    apiClient
      .fetchEvents(market ? { market } : undefined)
      .then((evs) => {
        if (active) setMarketEvents(evs);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [overview?.market]);

  useEffect(() => {
    let mounted = true;
    apiClient
      .fetchSymbols()
      .then((list) => {
        if (mounted) setSymbols(list);
      })
      .catch(() => {});
    loadSymbol('^GSPC');
    return () => {
      mounted = false;
    };
  }, [loadSymbol]);

  const handleSelectDateOnMinimap = (clickedDate: string) => {
    if (!overview) return;
    const nextEnd = clickedDate > endDate ? overview.max_date : endDate;
    loadReplayRange(overview.symbol, clickedDate, nextEnd, autoPlayOnClick);
  };

  const handleApplyRange = (nextStart: string, nextEnd: string) => {
    if (!nextStart || !nextEnd || nextStart > nextEnd) return;
    const targetSymbol = overview?.symbol ?? activeSymbol;
    loadReplayRange(targetSymbol, nextStart, nextEnd, false);
  };

  const loadSymbolWithRange = useCallback(
    async (symbol: string, start: string, end: string, autoStart: boolean) => {
      const reqId = requestGuardRef.current.next();
      setLoading(true);
      engine.pause();
      try {
        let ov = overviewRef.current;
        if (!ov || ov.symbol !== symbol) {
          ov = await apiClient.fetchOverview(symbol);
          if (!requestGuardRef.current.isCurrent(reqId)) return;
        }
        const res = await apiClient.fetchReplayBars({
          symbol: ov.symbol,
          start,
          end,
          contextDays: 60,
          limitBars: 1500,
        });
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        overviewRef.current = ov;
        setOverview(ov);
        commitReplayBars(ov.symbol, start, end, res, autoStart, ov);
      } catch (err) {
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        showToast(
          err instanceof ApiClientError ? err.message : '차트 데이터를 불러오지 못했습니다.',
          true
        );
      } finally {
        if (requestGuardRef.current.isCurrent(reqId)) {
          setLoading(false);
        }
      }
    },
    [commitReplayBars, engine, showToast]
  );

  const handleRunSimulation = useCallback(
    async (req: SimulateRequest, mode: 'replay' | 'instant') => {
      setSimLoading(true);
      try {
        const res = await apiClient.simulatePortfolio(req);
        gameRef.current = null;
        setGame(null);
        setPlayerBattle(null);
        simulationRef.current = res;
        setSimulation(res);
        setSimTab('hud');
        if (res.notice) {
          showToast(res.notice);
        }
        if (mode === 'instant') {
          setEndingOpen(true);
        } else {
          setEndingOpen(false);
          const primarySymbol = res.allocations.some((a) => a.symbol === activeSymbol)
            ? activeSymbol
            : res.allocations[0].symbol;
          await loadSymbolWithRange(
            primarySymbol,
            res.effective_start_date,
            res.effective_end_date,
            true
          );
        }
      } catch (err) {
        showToast(
          err instanceof ApiClientError ? err.message : '시뮬레이션 계산에 실패했습니다.',
          true
        );
      } finally {
        setSimLoading(false);
      }
    },
    [activeSymbol, loadSymbolWithRange, showToast]
  );

  const handleClearSimulation = useCallback(() => {
    simulationRef.current = null;
    setSimulation(null);
    setPlayerBattle(null);
    setEndingOpen(false);
    setSimTab('setup');
    chartRef.current?.setMarkers([]);
  }, []);

  const handleStartGameScenario = useCallback(
    async (scenario: GameScenario) => {
      setSimLoading(true);
      lastScenarioRef.current = scenario;
      try {
        const aiRes = await apiClient.simulatePortfolio({
          allocations: [{ symbol: scenario.symbol, weight: 1.0 }],
          start_date: scenario.startDate,
          end_date: scenario.endDate,
          currency: scenario.currency,
          initial_capital: scenario.initialCapital,
          recurring_amount: scenario.recurringAmount,
          frequency: scenario.frequency,
          strategy: 'dca',
          strategy_params: DEFAULT_STRATEGY_PARAMS,
        });
        simulationRef.current = null;
        setSimulation(null);
        setPlayerBattle(null);
        setEndingOpen(false);

        const initialGame = createManualGame(aiRes);
        gameRef.current = initialGame;
        lastGameTickKeyRef.current = '';
        setGame(initialGame);
        setRightDock('game');

        await loadSymbolWithRange(
          aiRes.allocations[0].symbol,
          aiRes.effective_start_date,
          aiRes.effective_end_date,
          true
        );
        showToast(`🎮 ${scenario.name} 시작! B(매수)·S(매도)로 AI 4종에 도전하세요.`);
      } catch (err) {
        showToast(
          err instanceof ApiClientError ? err.message : '게임 시나리오를 시작하지 못했습니다.',
          true
        );
      } finally {
        setSimLoading(false);
      }
    },
    [loadSymbolWithRange, showToast]
  );

  const displayBar = snapshot.liveBar ?? snapshot.currentBar;
  const displayTimeSec = snapshot.liveTimeSec ?? displayBar?.time ?? null;
  const isPlaying = snapshot.status === 'playing';
  const currentDateStr =
    displayTimeSec !== null && overview
      ? epochToDateStr(displayTimeSec, overview.timezone)
      : startDate || null;

  // Keep manual game deposit schedule & daily equity curve synced to replay date
  useEffect(() => {
    if (!gameRef.current || !currentDateStr || !displayBar) return;
    const key = `${currentDateStr}|${displayBar.close.toFixed(4)}`;
    if (lastGameTickKeyRef.current === key) return;
    lastGameTickKeyRef.current = key;
    setGame((prev) => {
      if (!prev) return prev;
      const next = advanceManualGameDate(prev, currentDateStr, displayBar.close);
      gameRef.current = next;
      return next;
    });
  }, [currentDateStr, displayBar]);

  const handleGameBuy = useCallback(
    (ratio: number) => {
      if (!gameRef.current || !displayBar || displayTimeSec === null || !currentDateStr) return;
      const beforeTrades = gameRef.current.trades.length;
      const next = executeManualBuy(gameRef.current, ratio, displayTimeSec, currentDateStr, displayBar.close);
      gameRef.current = next;
      setGame(next);
      if (next.trades.length > beforeTrades) {
        const last = next.trades[next.trades.length - 1];
        showToast(`▲ 매수 체결 · ${formatMoney(last.amount, next.currency, true)} @ ${last.price.toFixed(2)}`);
      }
    },
    [currentDateStr, displayBar, displayTimeSec, showToast]
  );

  const handleGameSell = useCallback(
    (ratio: number) => {
      if (!gameRef.current || !displayBar || displayTimeSec === null || !currentDateStr) return;
      const beforeTrades = gameRef.current.trades.length;
      const next = executeManualSell(gameRef.current, ratio, displayTimeSec, currentDateStr, displayBar.close);
      gameRef.current = next;
      setGame(next);
      if (next.trades.length > beforeTrades) {
        const last = next.trades[next.trades.length - 1];
        const pnlSign = last.realizedPnl >= 0 ? '+' : '';
        showToast(
          `▼ 매도 체결 · ${formatMoney(last.amount, next.currency, true)} (실현 ${pnlSign}${formatMoney(
            last.realizedPnl,
            next.currency,
            true
          )})`
        );
      }
    },
    [currentDateStr, displayBar, displayTimeSec, showToast]
  );

  const handleFinishBattle = useCallback(() => {
    if (!gameRef.current) return;
    engine.pause();
    const finalDate = currentDateStr ?? gameRef.current.endDate;
    const finalPrice = displayBar?.close ?? gameRef.current.avgCost;
    const result = finalizePlayerBattle(gameRef.current, finalDate, finalPrice);
    setPlayerBattle(result);
    setEndingOpen(true);
  }, [currentDateStr, displayBar?.close, engine]);

  const handleResetGameLobby = useCallback(() => {
    engine.pause();
    gameRef.current = null;
    setGame(null);
    setPlayerBattle(null);
    setEndingOpen(false);
    chartRef.current?.setMarkers([]);
  }, [engine]);

  const handleSelectHoldingSymbol = useCallback(
    (symbol: string) => {
      if (!simulation || symbol === activeSymbol) return;
      const targetStart =
        currentDateStr &&
        currentDateStr >= simulation.effective_start_date &&
        currentDateStr <= simulation.effective_end_date
          ? currentDateStr
          : simulation.effective_start_date;
      loadSymbolWithRange(symbol, targetStart, simulation.effective_end_date, false);
    },
    [activeSymbol, currentDateStr, loadSymbolWithRange, simulation]
  );

  const liveHud = useMemo(
    () =>
      simulation
        ? computeLiveHudSnapshot(simulation, currentDateStr, activeSymbol, displayBar?.close ?? null)
        : null,
    [simulation, currentDateStr, activeSymbol, displayBar?.close]
  );

  // Sync chart buy/sell markers strictly up to currentDateStr (never exposing future trades)
  useEffect(() => {
    const visibleBars = chartRef.current?.getBars() ?? [];
    const tz = overview?.timezone ?? 'America/New_York';
    if (game) {
      const markers = buildManualChartMarkers(
        game.trades,
        currentDateStr,
        visibleBars,
        tz,
        timeframe
      );
      chartRef.current?.setMarkers(markers);
      return;
    }
    if (!simulation) {
      chartRef.current?.setMarkers([]);
      return;
    }
    const markers = buildVisibleChartMarkers(
      simulation.selected.trades,
      activeSymbol,
      currentDateStr,
      visibleBars,
      tz,
      timeframe
    );
    chartRef.current?.setMarkers(markers);
  }, [
    game,
    simulation,
    activeSymbol,
    currentDateStr,
    overview?.timezone,
    timeframe,
    snapshot.currentIndex,
    loading,
  ]);

  const endingSimulation = playerBattle && game ? game.aiBenchmark : simulation;

  return (
    <div className="terminal-shell">
      <TopBar
        symbols={symbols}
        activeSymbol={activeSymbol}
        timezone={overview?.timezone ?? 'America/New_York'}
        currentBar={displayBar}
        liveTimeSec={displayTimeSec}
        isPlaying={isPlaying}
        referenceClose={referenceClose}
        timeframe={timeframe}
        chartMode={chartMode}
        simulatorOpen={rightDock === 'simulator'}
        hasSimulation={simulation !== null}
        gameOpen={rightDock === 'game'}
        hasGame={game !== null}
        newsOpen={newsOpen}
        onSelectSymbol={loadSymbol}
        onChangeTimeframe={handleChangeTimeframe}
        onChangeChartMode={setChartMode}
        onOpenUpload={() => setUploadOpen(true)}
        onToggleSimulator={() =>
          setRightDock((d) => (d === 'simulator' ? 'none' : 'simulator'))
        }
        onToggleGame={() => setRightDock((d) => (d === 'game' ? 'none' : 'game'))}
        onToggleNews={() => setNewsOpen((v) => !v)}
        onOpenEnding={() => {
          if (game) {
            handleFinishBattle();
          } else {
            setEndingOpen(true);
          }
        }}
      />

      <NewsTickerBar
        events={marketEvents}
        overviewBars={overview?.bars ?? []}
        symbolName={overview?.name ?? activeSymbol}
        market={overview?.market ?? 'US'}
        currentDateStr={currentDateStr}
        visible={newsOpen}
        onClose={() => setNewsOpen(false)}
      />

      <div className="workspace-stage">
        <MainReplayChart
          ref={chartRef}
          symbolName={overview?.name ?? activeSymbol}
          minDate={overview?.min_date ?? ''}
          timezone={overview?.timezone ?? 'America/New_York'}
          timeframe={timeframe}
          currentBar={displayBar}
          liveTimeSec={displayTimeSec}
          isPlaying={isPlaying}
          chartMode={chartMode}
          loading={loading}
        />

        <SimulatorPanel
          open={rightDock === 'simulator'}
          tab={simTab}
          symbols={symbols}
          activeSymbol={activeSymbol}
          startDate={startDate}
          endDate={endDate}
          minDate={overview?.min_date ?? ''}
          maxDate={overview?.max_date ?? ''}
          loading={simLoading}
          simulation={simulation}
          liveHud={liveHud}
          onChangeTab={setSimTab}
          onRunSimulation={handleRunSimulation}
          onSelectHoldingSymbol={handleSelectHoldingSymbol}
          onOpenEnding={() => setEndingOpen(true)}
          onClearSimulation={handleClearSimulation}
          onClose={() => setRightDock('none')}
        />

        <GameModePanel
          open={rightDock === 'game'}
          loading={simLoading}
          activeSymbol={activeSymbol}
          activeSymbolName={overview?.name ?? activeSymbol}
          startDate={startDate}
          endDate={endDate}
          currentDateStr={currentDateStr}
          livePrice={displayBar?.close ?? null}
          game={game}
          onStartScenario={handleStartGameScenario}
          onBuy={handleGameBuy}
          onSell={handleGameSell}
          onFinishBattle={handleFinishBattle}
          onResetToLobby={handleResetGameLobby}
          onClose={() => setRightDock('none')}
        />
      </div>

      <PlaybackBar
        status={snapshot.status}
        speedHoursPerSec={snapshot.speedHoursPerSec}
        progressRatio={snapshot.progressRatio}
        startDate={startDate}
        endDate={endDate}
        minDate={overview?.min_date ?? ''}
        maxDate={overview?.max_date ?? ''}
        autoPlayOnClick={autoPlayOnClick}
        onTogglePlay={() => engine.togglePlay()}
        onStepBack={() => {
          engine.stepBackward();
          syncVisibleToChart();
        }}
        onStepForward={() => engine.stepForward()}
        onReset={() => {
          engine.resetToStart();
          syncVisibleToChart(96);
        }}
        onChangeSpeed={(s) => engine.setSpeed(s)}
        onApplyRange={handleApplyRange}
        onToggleAutoPlay={() => setAutoPlayOnClick((v) => !v)}
      />

      <OverviewMinimap
        bars={overview?.bars ?? []}
        minDate={overview?.min_date ?? ''}
        maxDate={overview?.max_date ?? ''}
        currentDateStr={currentDateStr}
        forceSpoilerHide={game !== null}
        onSelectDate={handleSelectDateOnMinimap}
      />

      {toast && <div className={`toast-banner ${toast.isError ? 'error' : ''}`}>{toast.text}</div>}

      {uploadOpen && (
        <UploadModal
          symbol={activeSymbol}
          onClose={() => setUploadOpen(false)}
          onUploaded={(msg) => {
            showToast(msg);
            apiClient.fetchSymbols().then(setSymbols).catch(() => {});
            loadSymbol(activeSymbol);
          }}
        />
      )}

      {endingOpen && endingSimulation && (
        <EndingModal
          simulation={endingSimulation}
          playerBattle={playerBattle}
          onReplayFromStart={() => {
            setEndingOpen(false);
            if (playerBattle && lastScenarioRef.current) {
              handleStartGameScenario(lastScenarioRef.current);
              return;
            }
            const primarySymbol = endingSimulation.allocations.some((a) => a.symbol === activeSymbol)
              ? activeSymbol
              : endingSimulation.allocations[0].symbol;
            loadSymbolWithRange(
              primarySymbol,
              endingSimulation.effective_start_date,
              endingSimulation.effective_end_date,
              true
            );
          }}
          onEditStrategy={() => {
            setEndingOpen(false);
            if (playerBattle) {
              handleResetGameLobby();
              setRightDock('game');
            } else {
              setRightDock('simulator');
              setSimTab('setup');
            }
          }}
          onClose={() => setEndingOpen(false)}
        />
      )}
    </div>
  );
};
