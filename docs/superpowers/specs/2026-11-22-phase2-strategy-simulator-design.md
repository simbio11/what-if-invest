# What-If Invest — Phase 2: 포트폴리오 & 투자 전략 시뮬레이터 설계 스펙

- **작성일**: 2026-11-22
- **상태**: Approved (구현 진행)
- **프로젝트 경로**: `C:\Users\cmksc\orca\projects\what-if-invest`
- **브랜치**: `feat/phase2-strategy-simulator` (Phase 1 `master` 머지 완료 기반)
- **선행 스펙**: `docs/superpowers/specs/2026-11-22-phase1-chart-timemachine-design.md`

---

## 1. Phase 2 목표 및 비목표

### 목표 (In Scope)
1. **멀티 종목 포트폴리오 & 자금 모델**: 1~10개 종목과 비중(합 100%)으로 포트폴리오를 구성하고, 미국·한국 등 서로 다른 시장의 휴장일을 거래일 합집합 캘린더 + 직전 종가(`ffill`) 평가 + 종목 개장일 체결 규칙으로 정확히 정렬한다.
2. **4종 투자 전략 공정 비교 엔진**: 1회 시뮬레이션 실행 시 사용자가 선택한 주 전략과 함께 4종 전략(**거치식 `lump_sum`**, **정기 적립식 `dca`**, **고점 대비 하락 분할매수 `dip_buy`**, **이평선 가중 분할매수 `ma_weighted`**)을 **동일 기간·동일 총 투입 예정금**으로 동시 계산한다.
3. **트레이딩 터미널 우측 도킹 패널 (`320px`)**: 상단 바 `시뮬레이터` 토글로 여닫는 슬림 도킹 패널을 제공해, 닫았을 때는 메인 차트 가로폭 100%를 유지하고 열었을 때는 **전략 세팅 뷰**와 **실시간 HUD 뷰**를 제공한다.
4. **리플레이 연동 실시간 마커 & 60fps 평가자산 HUD**:
   - `lightweight-charts` v5 `createSeriesMarkers`를 사용해 현재 리플레이 날짜 이전(`date <= currentDate`) 체결만 메인 차트 캔들 아래에 `▲` 마커로 점진 공개한다(미래 체결 스포일러 완전 차단).
   - 리플레이 장중 현재가에 맞춰 포트폴리오 평가자산·수익률·보유 현금·낙폭(MDD)·최근 체결 피드를 실시간 업데이트한다.
5. **게임형 결말(Ending) 모달 & 4종 전략 비교 대시보드**:
   - 리플레이 종료(`onRangeEnd`) 또는 `[⚡ 결말 바로 보기]` 클릭 시 `S/A/B/C/D` 등급, 상황별 칭호, 한 줄 스토리, 핵심 지표 4카드, 4종 전략 자산 성장 곡선 차트, 4종 비교 성적표(`🏆 1위` 배지)를 즉시 표시한다.

### 비목표 (Out of Scope for Phase 2)
- 미래 블라인드 수동 매수/매도 버튼 플레이 및 역사적 뉴스 티커 (Phase 3)
- 실제 환율 시계열을 반영한 원/달러 환노출 계산 (초장기 1927~ 구간 일관성을 위해 순수 수익률/환헤지 기준 + `₩/＄` 표시 통화 전환으로 통일)
- 세금·매매 수수료·배당 재투자 분리 과세 모델링

---

## 2. 아키텍처 (방식 A: 백엔드 통합 시뮬레이션 엔진 + 프론트엔드 리플레이 동기화)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Frontend (React + Vite + TypeScript + Lightweight Charts v5)            │
│                                                                         │
│  [TopBar] ── 시뮬레이터 토글 ──► [SimulatorPanel (320px 도킹)]           │
│     │                              ├── 전략 세팅 뷰 (포트폴리오/4종 전략) │
│     │                              └── 실시간 HUD 뷰 (자산/MDD/체결 피드)│
│  [MainReplayChart] ◄── createSeriesMarkers (현재 날짜 이하 매수 마커)    │
│     ▲                                                                   │
│  [ReplayEngine] ── onRangeEnd ──► [EndingModal (S~D 등급 + 4종 비교)]    │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ POST /api/simulate (JSON, ~50ms)
┌────────────────────────────────────▼────────────────────────────────────┐
│ Backend (Python FastAPI)                                                │
│                                                                         │
│  [POST /api/simulate]                                                   │
│        │                                                                │
│  [PortfolioSimulator] (backend/app/services/simulator.py)               │
│   ├── MarketDataResolver.get_daily_dataframe(symbol) (기존 캐시 재사용)  │
│   ├── Multi-Symbol Calendar Alignment (공통 시작일 보정 + ffill 평가)    │
│   ├── 4 Strategy Engines: dca | lump_sum | dip_buy | ma_weighted        │
│   └── Metrics (CAGR, MDD, Peak/Trough) & Ending Grade/Title Evaluator   │
└─────────────────────────────────────────────────────────────────────────┘
```

### 신규 및 수정 파일 구조
- **Backend**
  - `backend/app/models.py`: 시뮬레이션 요청/응답 Pydantic v2 모델 추가
  - `backend/app/services/resolver.py`: `get_daily_dataframe(symbol)` 공개 헬퍼 노출
  - `backend/app/services/simulator.py`: 멀티 종목 정렬, 4종 전략 실행기, 성과 지표 및 게임형 결말 산출기
  - `backend/app/api/routes.py`: `POST /api/simulate` 라우트 추가
  - `backend/tests/test_simulator.py`: 4종 전략 회계 항등식·예산 보존·휴장일 정렬·이평선 워밍업·엔딩 등급 단위 테스트
  - `backend/tests/test_api.py`: `POST /api/simulate` 정상(`200`) 및 오류(`400`/`404`) 통합 테스트 추가
- **Frontend**
  - `frontend/src/api/client.ts`: `simulatePortfolio()` 및 시뮬레이션 요청/응답 타입 추가
  - `frontend/src/engine/simulationSync.ts`: 순수 TS 헬퍼 — 현재 리플레이 날짜 기준 미래 마커 차단, 타임프레임별 마커 타임스탬프 정렬, 장중 현재가 기반 실시간 평가자산/수익률/MDD 보간, 통화 포맷터
  - `frontend/src/components/SimulatorPanel.tsx`: 우측 `320px` 도킹 패널 (전략 세팅 뷰 + 실시간 HUD 뷰)
  - `frontend/src/components/EndingModal.tsx`: 게임형 결말 모달 (`S~D` 배지 + 4 KPI 카드 + SVG 자산 성장 곡선 비교 + 4종 전략 성적표)
  - `frontend/src/components/MainReplayChart.tsx`: `lightweight-charts` v5 `createSeriesMarkers` 연동 (`setMarkers` 명령형 핸들)
  - `frontend/src/components/TopBar.tsx`: 우측 `시뮬레이터` 토글 버튼 및 활성 시뮬레이션 배지 추가
  - `frontend/src/App.tsx`: 시뮬레이션 상태·리플레이 연동·종목 클릭 전환·`onRangeEnd` 결말 모달 트리거 통합
  - `frontend/src/styles/terminal.css`: 도킹 패널·전략 카드·HUD 게이지·결말 모달 다크 트레이딩 스타일 추가
  - `frontend/tests/simulationSync.test.ts` & `frontend/src/terminal.test.tsx`: 시뮬레이션 동기화 및 컴포넌트 SSR 테스트

---

## 3. 시뮬레이션 엔진 상세 규칙 (`PortfolioSimulator`)

### 3.1 포트폴리오 정렬 및 공통 구간 보정
1. **비중 검증**: `allocations`는 1~10개, 중복 심볼 불가, 모든 `weight > 0`, 합계 `1.0 ± 0.005` 범위여야 하며 내부적으로 합 `1.0`으로 정규화한다.
2. **상장일 차이 자동 보정**:
   - 각 종목 일봉 DataFrame을 `MarketDataResolver`에서 조회한다(1개라도 존재하지 않으면 `404 SYMBOL_NOT_FOUND`).
   - `effective_start = max(start_date, max(df.min_date for all symbols))`
   - `effective_end = min(end_date, min(df.max_date for all symbols))`
   - `effective_start >= effective_end`이면 `400 INVALID_DATE_RANGE`.
   - `effective_start > start_date` 또는 `effective_end < end_date`이면 한국어 안내 문구를 `notice`에 담아 반환한다.
3. **거래일 합집합 캘린더 & 휴장일 처리**:
   - `[effective_start, effective_end]` 내 모든 구성 종목 거래일의 오름차순 합집합 `calendar`를 구성한다.
   - 종목별 `is_open[d]`(당일 실제 거래 존재 여부)와 `price[d]`(휴장일은 직전 종가 `ffill`, 첫날은 `effective_start` 이하 가장 최근 종가)를 준비한다.
   - 매수 주문이 발생한 날 특정 종목이 휴장이라면 해당 금액은 `pending_cash[symbol]`에 보관해 두었다가 그 종목이 다음에 개장하는 첫 거래일 종가에 즉시 체결한다.
   - 매일 회계 항등식 보장: `total_equity == sum(shares[s] * price[s]) + free_cash + sum(pending_cash[s])`.

### 3.2 정기 투입 스케줄 & 총 투입 예정금 공정성
- `initial_capital >= 0`, `recurring_amount >= 0`, `frequency ∈ {"daily", "weekly", "monthly"}`.
- 정기 투입일 집합 `recurring_dates`:
  - `daily`: `calendar`의 모든 거래일
  - `weekly`: 각 ISO `(year, iso_week)`의 첫 거래일
  - `monthly`: 각 `(year, month)`의 첫 거래일
- 총 투입 예정금: `total_planned_capital = initial_capital + recurring_amount * len(recurring_dates)` (`> 0` 필수).
- **4종 전략 모두 정확히 동일한 `total_planned_capital`을 투입**받으므로 수익률·최종 자산 비교가 완전히 공정하다.

### 3.3 4종 전략 실행 규칙
1. **정기 적립식 (`dca`)**:
   - 첫날 `initial_capital`, 각 `recurring_date`마다 `recurring_amount`를 입금해 즉시 포트폴리오 비중대로 전액 매수(`reason: "initial"` 또는 `"dca"`).
2. **거치식 (`lump_sum`)**:
   - 첫날 `total_planned_capital` 전액을 일시 입금해 즉시 포트폴리오 비중대로 전액 매수(`reason: "lump_sum"`). 이후 추가 입금 없음.
3. **고점 대비 하락 분할매수 (`dip_buy`)**:
   - 첫날 `initial_capital`, 각 `recurring_date`마다 `recurring_amount`를 대기 현금(`free_cash`)에 적립.
   - 포트폴리오 가중 기준지수(`index[d] = sum(weight[s] * (price[s][d] / price[s][0]))`)와 누적 최고점 `peak = max(index[0..d])`를 매일 갱신하고, `drawdown_pct = (index[d] / peak - 1.0) * 100.0`을 계산한다.
   - 설정 가능한 `dip_tiers`(기본: `-5%→25%`, `-10%→35%`, `-20%→50%`, `-30%→100%`)와 `dip_cooldown_days`(기본 `5`거래일)를 적용한다.
   - `free_cash > 1e-6`, 마지막 하락 매수로부터 `dip_cooldown_days` 이상 경과, 그리고 `drawdown_pct <= -tier.drop_pct`를 만족하는 가장 깊은 단계를 선택해 `deploy = free_cash * tier.buy_ratio`를 포트폴리오 비중대로 매수(`reason: "dip_-5%"` 등).
4. **이평선 가중 분할매수 (`ma_weighted`)**:
   - 각 종목의 전체 과거 일봉을 사용해 `effective_start` 이전 `ma_window`일(기본 `120`, 선택 `20/60/120/200`) 워밍업을 포함한 단순이동평균(`SMA`)을 사전 계산한다(초기 상장 직후 구간은 가용 `min_periods=1` 사용).
   - 입금일(첫날 `initial_capital`, 각 `recurring_date`의 `recurring_amount`)마다 입금액을 `free_cash`에 더한 뒤, 각 종목 `s`에 대해 기준 배정액 `base_s = deposit * weight[s]`를 산출한다.
   - `price[s] >= sma[s]`이면 `target_s = base_s * ma_above_mult`(기본 `0.5`, 나머지 현금 축적, `reason: "ma_above"`).
   - `price[s] < sma[s]`이면 `target_s = base_s * ma_below_mult`(기본 `2.0`, 보유 `free_cash` 한도 내 집중 매수, `reason: "ma_below"`).
   - 여러 종목이 동시에 `free_cash`를 초과해 요청하면 요청 비율대로 `free_cash`를 비례 배분해 음수 현금을 원천 차단한다.

### 3.4 성과 지표 및 게임형 결말 규칙
- **총 수익률**: `(final_equity - total_deposited) / total_deposited * 100`
- **CAGR**: `years = max((end_dt - start_dt).days / 365.25, 1/365.25)`; `final_equity > 0`이면 `((final_equity / total_deposited) ** (1 / years) - 1) * 100` (단, 30일 미만 초단기 구간은 과도한 연환산 왜곡 방지를 위해 `years = max(days / 365.25, 30 / 365.25)` 또는 `total_return_pct`로 안전 클램핑)
- **최대 낙폭 (MDD)**: 일별 총 평가자산 기준 고점 대비 최대 하락률(`0.0` 이하 퍼센트, 예: `-34.2%`). (단, 신규 입금으로 인한 왜곡을 줄이기 위해 포트폴리오 평가자산 기준 MDD와 원금 대비 최대 손실 중 직관적인 자산 고점 대비 낙폭 `min((equity - running_peak_equity) / running_peak_equity * 100)`을 기록)
- **등급 (`S / A / B / C / D`)**:
  - `S`: `total_return_pct >= 100` 이고 `cagr_pct >= 12` (또는 `total_return_pct >= 200`)
  - `A`: `total_return_pct >= 40` 이고 `cagr_pct >= 7`
  - `B`: `total_return_pct >= 10` 이고 `cagr_pct >= 2`
  - `C`: `total_return_pct >= -10`
  - `D`: `total_return_pct < -10`
- **상황별 칭호 (결정론적 매핑)**:
  - `dip_buy`이면서 `cash_ratio >= 0.45`이고 DCA보다 성과 낮음 → **"현금 대기의 역설"**
  - `dip_buy`이면서 DCA 대비 초과수익 `+5%p` 이상 → **"폭락장의 포식자"**
  - `ma_weighted`이면서 DCA 대비 초과수익 `+3%p` 이상 → **"이평선 스나이퍼"**
  - `lump_sum`이면서 `S/A` 등급 → **"야수의 심장, 올인 마스터"**
  - `dca`이면서 `S/A` 등급 → **"꾸준한 적립의 승리자"**
  - `MDD <= -35%`를 견디고 플러스 수익 마감 → **"강철 멘탈의 생존자"**
  - 등급별 기본 칭호: `S` *"전설의 복리 마스터"*, `A` *"숙련된 타임머신 투자자"*, `B` *"안정적 자산 설계자"*, `C` *"버티기의 미학"*, `D` *"역사의 수업료"*

---

## 4. REST API 계약 (`POST /api/simulate`)

### 요청 (`SimulateRequest`)
```json
{
  "allocations": [
    { "symbol": "^GSPC", "weight": 0.6 },
    { "symbol": "^IXIC", "weight": 0.4 }
  ],
  "start_date": "2008-09-01",
  "end_date": "2015-12-31",
  "currency": "KRW",
  "initial_capital": 10000000,
  "recurring_amount": 1000000,
  "frequency": "monthly",
  "strategy": "dip_buy",
  "strategy_params": {
    "dip_tiers": [
      { "drop_pct": 5, "buy_ratio": 0.25 },
      { "drop_pct": 10, "buy_ratio": 0.35 },
      { "drop_pct": 20, "buy_ratio": 0.50 },
      { "drop_pct": 30, "buy_ratio": 1.0 }
    ],
    "dip_cooldown_days": 5,
    "ma_window": 120,
    "ma_above_mult": 0.5,
    "ma_below_mult": 2.0
  }
}
```

### 응답 (`SimulateResponse`, `200 OK`)
```json
{
  "currency": "KRW",
  "effective_start_date": "2008-09-02",
  "effective_end_date": "2015-12-31",
  "notice": null,
  "allocations": [
    { "symbol": "^GSPC", "name": "S&P 500", "weight": 0.6 },
    { "symbol": "^IXIC", "name": "NASDAQ 종합", "weight": 0.4 }
  ],
  "selected": {
    "summary": {
      "strategy": "dip_buy",
      "strategy_label": "하락 분할매수",
      "total_deposited": 98000000,
      "final_equity": 172450000,
      "final_cash": 4120000,
      "net_profit": 74450000,
      "total_return_pct": 75.97,
      "cagr_pct": 8.02,
      "max_drawdown_pct": -28.4,
      "buy_count": 34,
      "peak_date": "2015-07-20",
      "peak_equity": 178100000,
      "trough_date": "2009-03-09",
      "trough_drawdown_pct": -28.4,
      "win_vs_dca_pct": 4.15
    },
    "ending": {
      "grade": "A",
      "title": "숙련된 타임머신 투자자",
      "subtitle": "2008-09-02~2015-12-31 구간에서 원금 대비 1.76배 자산을 달성했습니다.",
      "highlights": [
        "정기 적립식(DCA) 대비 +4.15%p 초과 성과",
        "최대 낙폭 -28.4% 구간을 통과하며 총 34회 분할 체결"
      ]
    },
    "timeline": [
      {
        "date": "2008-09-02",
        "equity": 10000000,
        "deposited": 10000000,
        "cash": 10000000,
        "return_pct": 0.0,
        "drawdown_pct": 0.0,
        "holdings": [
          { "symbol": "^GSPC", "shares": 0.0, "price": 1277.58, "value": 0.0, "cost_basis": 0.0, "return_pct": 0.0 }
        ]
      }
    ],
    "trades": [
      {
        "date": "2008-09-15",
        "symbol": "^GSPC",
        "amount": 1650000,
        "price": 1192.7,
        "shares": 1383.4158,
        "reason": "dip_-5%",
        "reason_label": "고점 -5% 하락 분할매수"
      }
    ]
  },
  "comparisons": [
    {
      "rank": 1,
      "summary": { "...": "..." },
      "equity_curve": [
        { "date": "2008-09-02", "equity": 10000000, "deposited": 10000000 }
      ]
    }
  ]
}
```

### 오류 코드
- `400 INVALID_ALLOCATION`: 종목 0개/10개 초과, 중복 심볼, 음수/0 비중, 비중 합 `!= 1.0`
- `400 INVALID_SIMULATION_PARAMS`: 음수 자금, 총 투입 예정금 0, 잘못된 파라미터 범위
- `400 INVALID_DATE_RANGE`: `start_date >= end_date` 또는 공통 거래 구간 부족
- `404 SYMBOL_NOT_FOUND`: 포트폴리오 내 존재하지 않는 심볼

---

## 5. 프론트엔드 리플레이 동기화 & UI 규칙

1. **미래 스포일러 완전 차단 (`simulationSync.ts`)**:
   - `visibleTrades = trades.filter(t => t.date <= currentDateStr)`
   - 차트 마커는 `visibleTrades` 중 현재 보고 있는 `activeSymbol` 체결만 필터링하고, 현재 차트에 로드된 봉 배열(`visibleChartBars`)에서 해당 거래일(또는 주봉의 경우 해당 주)에 대응하는 가장 적절한 봉의 `time`에 `▲` 마커를 배치한다.
   - `lightweight-charts` v5의 `createSeriesMarkers(seriesApi, markers)` 플러그인 인스턴스를 차트 시리즈 생성 시 1회 부착하고, 마커 변경 시 `markersPlugin.setMarkers(sortedMarkers)`만 호출한다(시리즈 재생성 시 플러그인도 함께 갱신).
2. **실시간 장중 평가자산 보간**:
   - 현재 날짜 `currentDateStr` 이하의 가장 최근 `timeline` 스냅샷 `point`를 이진 탐색으로 조회한다.
   - 현재 차트에서 보고 있는 `activeSymbol`의 실시간 캔들 종가 `livePrice`가 존재하면, 해당 종목의 `shares * livePrice`로 평가금액을 즉시 치환해 60fps 틱마다 자산·수익률·종목 수익률이 부드럽게 움직이도록 계산한다.
3. **종목 전환 & 리플레이 연동**:
   - 시뮬레이션 도킹 패널의 `보유 종목` 리스트에서 다른 구성 종목(예: `S&P 500` → `NASDAQ`)을 클릭하면 시뮬레이션 상태를 유지한 채 메인 차트만 해당 종목으로 전환하고, 그 종목의 매수 마커를 현재 시점까지 즉시 표시한다.
4. **결말 모달 트리거**:
   - 시뮬레이션이 활성화된 상태에서 리플레이가 `end_date`에 도달(`onRangeEnd`)하면 `EndingModal`을 자동으로 연다.
   - 리플레이 도중 언제든 `[⚡ 결말 바로 보기]`를 누르면 즉시 모달을 열어 4종 전략 성적표를 확인할 수 있다.
