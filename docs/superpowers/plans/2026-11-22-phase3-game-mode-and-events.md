# Phase 3: Blind Game Mode & Historical News Ticker Implementation Plan

**Goal:** Deliver historical market event news ticker (`GET /api/events` + `NewsTickerBar`) and blind manual trading vs 4 AI strategies battle mode (`manualGameEngine.ts`, `GameModePanel`, buy/sell chart markers, forced minimap spoiler shield, and 5-way Player vs AI `EndingModal`).

**Spec:** `docs/superpowers/specs/2026-11-22-phase3-game-mode-and-events-design.md`

---

## Tasks

### Task 1: Backend Historical Events Catalog & `GET /api/events`
- **Files:**
  - Modify: `backend/app/models.py` (`EventImpact`, `EventMarket`, `MarketEvent`, `EventsResponse`)
  - Create: `backend/app/services/events.py` (45+ curated 1929–2025 US/KR/GLOBAL events + filtering)
  - Modify: `backend/app/api/routes.py` (`GET /api/events`)
  - Create: `backend/tests/test_events.py` + extend `backend/tests/test_api.py`
- **Verification:** `backend/.venv/Scripts/python.exe -m pytest -v`

### Task 2: Frontend `manualGameEngine.ts` + API Client + Unit Tests
- **Files:**
  - Modify: `frontend/src/api/client.ts` (`MarketEvent`, `fetchEvents`)
  - Create: `frontend/src/engine/manualGameEngine.ts` (fair cash deposit sync with AI timeline, fractional buy/sell, realized PnL & avg cost, live VS AI 5-way leaderboard strictly `<= currentDateStr`, manual buy/sell chart markers builder, Player vs AI battle ending & curve builder)
  - Create: `frontend/tests/manualGameEngine.test.ts` (accounting invariants, fair deposit sync, no future leakage, buy/sell avg cost & realized PnL, 5-way battle ranking & ending titles)
- **Verification:** `npm --prefix frontend test`

### Task 3: Frontend `NewsTickerBar`, `GameModePanel`, `OverviewMinimap` Spoiler Lock & `EndingModal` 5-Way Battle
- **Files:**
  - Create: `frontend/src/components/NewsTickerBar.tsx`
  - Create: `frontend/src/components/GameModePanel.tsx`
  - Modify: `frontend/src/components/OverviewMinimap.tsx` (`forceSpoilerHide` support)
  - Modify: `frontend/src/components/EndingModal.tsx` (optional `playerBattle` 5-way leaderboard + cyan player equity curve + battle ending badge)
  - Modify: `frontend/src/components/TopBar.tsx` (`뉴스` toggle + `🎮 게임 대결` button)
  - Modify: `frontend/src/App.tsx` (wire news events fetch, game mode lifecycle, `B`/`S` hotkeys, manual buy/sell markers, auto-ending on `onRangeEnd`)
  - Modify: `frontend/src/styles/terminal.css` (ticker bar, game panel, buy/sell action buttons, live leaderboard, 5-way ending styles)
  - Modify: `frontend/src/terminal.test.tsx` (SSR tests for `NewsTickerBar`, `GameModePanel`, and 5-way `EndingModal`)
- **Verification:** `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, `npm --prefix frontend run build`

### Task 4: Full Verification & Commit
- Run backend pytest + live `/api/events` & `/api/simulate` smoke checks + frontend typecheck/vitest/build.
