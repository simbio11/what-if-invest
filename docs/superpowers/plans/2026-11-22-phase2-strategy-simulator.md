# Phase 2: Portfolio & Investment Strategy Simulator Implementation Plan

**Goal:** Implement the Phase 2 multi-symbol portfolio & 4-strategy simulator (`dca`, `lump_sum`, `dip_buy`, `ma_weighted`), expose `POST /api/simulate`, integrate a slim `320px` right docking panel (Settings + Live HUD), render future-hidden real-time buy markers on `lightweight-charts` v5, and show a game-style Ending Modal (`S–D` rank + 4-strategy comparison dashboard) on replay completion or instant skip.

**Spec:** `docs/superpowers/specs/2026-11-22-phase2-strategy-simulator-design.md`

---

## Tasks

### Task 1: Backend Simulation Models, Resolver Daily Helper & Core `PortfolioSimulator` Engine
- **Files:**
  - Modify: `backend/app/models.py` (add `AllocationItem`, `DipTier`, `StrategyParams`, `SimulateRequest`, `HoldingSnapshot`, `TimelinePoint`, `TradeRecord`, `SimulationSummary`, `EndingCard`, `SelectedStrategyResult`, `StrategyComparisonItem`, `EquityCurvePoint`, `ResolvedAllocation`, `SimulateResponse`)
  - Modify: `backend/app/services/resolver.py` (add `get_daily_dataframe(symbol: str) -> tuple[PresetSpec, pd.DataFrame, str | None]`)
  - Create: `backend/app/services/simulator.py` (`PortfolioSimulator`, validation errors `InvalidAllocationError`, `InvalidSimulationParamsError`, multi-symbol alignment + holiday `ffill` + deferred holiday execution, 4 strategies with equal planned capital, CAGR/MDD/peak/trough metrics, deterministic `S–D` grade & title evaluator, downsampled comparison curves)
  - Create: `backend/tests/test_simulator.py` (accounting identity on every day, identical total planned capital across 4 strategies, dip-buy tiers & cooldown, MA warmup + `0.5x`/`2.0x` weighting, multi-symbol holiday `ffill` & effective start date adjustment, deterministic ending grades)
- **Verification:** `backend/.venv/Scripts/python.exe -m pytest tests/test_simulator.py -v`

### Task 2: Backend `POST /api/simulate` API Endpoint & Integration Tests
- **Files:**
  - Modify: `backend/app/api/routes.py` (wire `PortfolioSimulator(resolver)` and `POST /api/simulate` returning `200`, `400 INVALID_ALLOCATION`, `400 INVALID_SIMULATION_PARAMS`, `400 INVALID_DATE_RANGE`, `404 SYMBOL_NOT_FOUND`)
  - Modify: `backend/tests/test_api.py` (add happy path & error code integration tests for `/api/simulate`)
- **Verification:** `backend/.venv/Scripts/python.exe -m pytest -v` (all backend tests pass)

### Task 3: Frontend API Client & Pure `simulationSync.ts` Engine Helpers
- **Files:**
  - Modify: `frontend/src/api/client.ts` (add TypeScript types & `apiClient.simulatePortfolio(req)`)
  - Create: `frontend/src/engine/simulationSync.ts` (currency formatters `KRW`/`USD`, binary search timeline lookup by `currentDateStr`, 60fps intraday live equity/return/drawdown interpolation using active symbol's live candle close, future-hidden trade filtering, timeframe-aware `SeriesMarker<UTCTimestamp>[]` builder for `1H`/`4H`/`1D`/`1W`)
  - Create: `frontend/tests/simulationSync.test.ts` (unit tests for future hiding, intraday live equity interpolation, marker mapping across timeframes, currency formatting)
- **Verification:** `npm --prefix frontend test`

### Task 4: Frontend Terminal UI — Chart Markers, `SimulatorPanel`, `EndingModal`, `TopBar` & `App` Integration
- **Files:**
  - Modify: `frontend/src/components/MainReplayChart.tsx` (attach `lightweight-charts` v5 `createSeriesMarkers` plugin, expose `setMarkers(markers)` on `MainReplayChartHandle`, preserve markers on candlestick/line mode switches)
  - Create: `frontend/src/components/SimulatorPanel.tsx` (`320px` right docking panel with `전략 설정` view and `실시간 HUD` view; multi-symbol portfolio editor, equal-weight button, currency toggle, capital/frequency inputs, 4 strategy cards + tunable parameters, live equity/profit/cash/MDD HUD, clickable holdings to switch main chart, live trade feed, `[▶ 시뮬레이션 시작]` & `[⚡ 결말 바로 보기]`)
  - Create: `frontend/src/components/EndingModal.tsx` (game-style ending modal with `S–D` rank badge, Korean title & story, 4 KPI cards, responsive SVG multi-strategy equity curve chart vs deposited principal, 4-strategy comparison table with `🏆 1위` badge and DCA delta)
  - Modify: `frontend/src/components/TopBar.tsx` (add `시뮬레이터` toggle button + active indicator)
  - Modify: `frontend/src/App.tsx` (connect simulator state, chart markers, live HUD sync, holding symbol switch preserving simulation, auto-open `EndingModal` on `onRangeEnd`)
  - Modify: `frontend/src/styles/terminal.css` (dark terminal styles for workspace row, 320px docking panel, strategy cards, MDD gauge, trade feed, and EndingModal)
  - Modify: `frontend/src/terminal.test.tsx` (SSR & helper tests for `SimulatorPanel`, `EndingModal`, and updated `TopBar`)
- **Verification:** `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, `npm --prefix frontend run build`

### Task 5: End-to-End Live Verification & Final Review
- Run full backend pytest suite + frontend typecheck/vitest/build.
- Exercise live backend `POST /api/simulate` against cached `^GSPC` + `^IXIC` 2008–2015 data to verify real response payload, timing, strategy ranking, and ending card output.
- Check `git status` and `git diff --stat`, commit cleanly.
