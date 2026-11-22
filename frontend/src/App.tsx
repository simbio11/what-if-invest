import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiClient,
  ApiClientError,
  type OverviewResponse,
  type SymbolInfo,
} from './api/client';
import { MainReplayChart, type MainReplayChartHandle } from './components/MainReplayChart';
import { OverviewMinimap } from './components/OverviewMinimap';
import { PlaybackBar } from './components/PlaybackBar';
import { TopBar } from './components/TopBar';
import { UploadModal } from './components/UploadModal';
import { ReplayEngine } from './engine/replayEngine';
import type { ReplayBar, ReplaySnapshot } from './engine/types';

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

export const App: React.FC = () => {
  const [symbols, setSymbols] = useState<SymbolInfo[]>([]);
  const [activeSymbol, setActiveSymbol] = useState<string>('^GSPC');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [referenceClose, setReferenceClose] = useState<number | null>(null);
  const [chartMode, setChartMode] = useState<'candlestick' | 'line'>('candlestick');
  const [autoPlayOnClick, setAutoPlayOnClick] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [uploadOpen, setUploadOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [snapshot, setSnapshot] = useState<ReplaySnapshot>({
    status: 'idle',
    speedHoursPerSec: 6,
    currentIndex: 0,
    replayStartIndex: 0,
    totalLoaded: 0,
    hasMore: false,
    currentBar: null,
    progressRatio: 0,
  });

  const [engine] = useState<ReplayEngine>(() => new ReplayEngine());
  const chartRef = useRef<MainReplayChartHandle | null>(null);
  const requestGuardRef = useRef<RequestGuard>(createRequestGuard());
  const overviewRef = useRef<OverviewResponse | null>(null);
  const nextCursorRef = useRef<string | null>(null);
  const rangeRef = useRef({ symbol: '^GSPC', start: '', end: '' });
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

  const loadReplayRange = useCallback(
    async (
      symbol: string,
      start: string,
      end: string,
      autoStart: boolean,
      existingRequestId?: number
    ) => {
      const reqId = existingRequestId ?? requestGuardRef.current.next();
      setLoading(true);
      rangeRef.current = { symbol, start, end };
      nextCursorRef.current = null;
      try {
        const res = await apiClient.fetchReplayBars({
          symbol,
          start,
          end,
          contextDays: 60,
          limitBars: 1500,
        });
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        nextCursorRef.current = res.next_cursor;
        engine.load(res.bars, res.has_more);
        const visible = engine.getVisibleBars();
        setReferenceClose(visible.length > 0 ? visible[visible.length - 1].close : null);
        chartRef.current?.setBars(visible);
        if (autoStart) {
          engine.play();
        }
      } catch (err) {
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        showToast(
          err instanceof ApiClientError ? err.message : '리플레이 데이터를 불러오지 못했습니다.',
          true
        );
      } finally {
        if (requestGuardRef.current.isCurrent(reqId)) {
          setLoading(false);
        }
      }
    },
    [engine, showToast]
  );

  const loadSymbol = useCallback(
    async (symbol: string) => {
      const reqId = requestGuardRef.current.next();
      setLoading(true);
      setActiveSymbol(symbol);
      engine.pause();
      nextCursorRef.current = null;
      try {
        const ov = await apiClient.fetchOverview(symbol);
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        overviewRef.current = ov;
        setOverview(ov);
        if (ov.notice) showToast(ov.notice);
        const defaultStart = resolveDefaultStartDate(ov);
        setStartDate(defaultStart);
        setEndDate(ov.max_date);
        await loadReplayRange(ov.symbol, defaultStart, ov.max_date, false, reqId);
      } catch (err) {
        if (!requestGuardRef.current.isCurrent(reqId)) return;
        setActiveSymbol((prev) => overviewRef.current?.symbol ?? prev);
        showToast(err instanceof ApiClientError ? err.message : '심볼을 불러오지 못했습니다.', true);
      } finally {
        if (requestGuardRef.current.isCurrent(reqId)) {
          setLoading(false);
        }
      }
    },
    [engine, loadReplayRange, showToast]
  );

  useEffect(() => {
    engine.setHooks({
      onBarUpdate: (formingBar: ReplayBar) => {
        chartRef.current?.updateBar(formingBar);
      },
      onBarClose: (closedBar: ReplayBar) => {
        chartRef.current?.updateBar(closedBar);
      },
      onRangeEnd: () => {
        showToast('선택한 구간의 리플레이가 종료되었습니다.');
      },
      onNeedMoreBars: async () => {
        const cursor = nextCursorRef.current;
        if (!cursor) return;
        const reqId = requestGuardRef.current.current();
        const { symbol, start, end } = rangeRef.current;
        try {
          const next = await apiClient.fetchReplayBars({
            symbol,
            start,
            end,
            cursor,
            limitBars: 1500,
          });
          if (!requestGuardRef.current.isCurrent(reqId)) return;
          nextCursorRef.current = next.next_cursor;
          engine.appendBars(next.bars, next.has_more);
        } catch {
          if (!requestGuardRef.current.isCurrent(reqId)) return;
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

  // Keyboard shortcuts: Space (play/pause), Left/Right (step)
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
        chartRef.current?.setBars(engine.getVisibleBars());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine]);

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
    setActiveSymbol(overview.symbol);
    setStartDate(clickedDate);
    setEndDate(nextEnd);
    loadReplayRange(overview.symbol, clickedDate, nextEnd, autoPlayOnClick);
  };

  const handleApplyRange = (nextStart: string, nextEnd: string) => {
    if (!nextStart || !nextEnd || nextStart > nextEnd) return;
    const targetSymbol = overview?.symbol ?? activeSymbol;
    setActiveSymbol(targetSymbol);
    setStartDate(nextStart);
    setEndDate(nextEnd);
    loadReplayRange(targetSymbol, nextStart, nextEnd, false);
  };

  const currentDateStr =
    snapshot.currentBar && overview
      ? epochToDateStr(snapshot.currentBar.time, overview.timezone)
      : startDate || null;

  return (
    <div className="terminal-shell">
      <TopBar
        symbols={symbols}
        activeSymbol={activeSymbol}
        timezone={overview?.timezone ?? 'America/New_York'}
        currentBar={snapshot.currentBar}
        referenceClose={referenceClose}
        chartMode={chartMode}
        onSelectSymbol={loadSymbol}
        onChangeChartMode={setChartMode}
        onOpenUpload={() => setUploadOpen(true)}
      />

      <MainReplayChart
        ref={chartRef}
        symbolName={overview?.name ?? activeSymbol}
        chartMode={chartMode}
        loading={loading}
      />

      <PlaybackBar
        status={snapshot.status}
        speedHoursPerSec={snapshot.speedHoursPerSec}
        startDate={startDate}
        endDate={endDate}
        minDate={overview?.min_date ?? ''}
        maxDate={overview?.max_date ?? ''}
        autoPlayOnClick={autoPlayOnClick}
        onTogglePlay={() => engine.togglePlay()}
        onStepBack={() => {
          engine.stepBackward();
          chartRef.current?.setBars(engine.getVisibleBars());
        }}
        onStepForward={() => engine.stepForward()}
        onReset={() => {
          engine.resetToStart();
          chartRef.current?.setBars(engine.getVisibleBars());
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
    </div>
  );
};
