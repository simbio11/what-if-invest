# What-If Invest — Phase 3: 블라인드 게임 모드 & 역사적 뉴스 티커 설계 스펙

- **작성일**: 2026-11-22
- **상태**: Approved (구현 진행)
- **프로젝트 경로**: `C:\Users\cmksc\orca\projects\what-if-invest`
- **브랜치**: `feat/phase3-game-mode-and-events` (Phase 1·2 `master` 머지 완료 기반)
- **선행 스펙**:
  - `docs/superpowers/specs/2026-11-22-phase1-chart-timemachine-design.md`
  - `docs/superpowers/specs/2026-11-22-phase2-strategy-simulator-design.md`

---

## 1. Phase 3 목표 및 핵심 체험

Phase 1의 **차트 타임머신**과 Phase 2의 **4종 자동 전략 시뮬레이터** 위에, 사용자가 미래를 모르는 상태에서 직접 매수·매도 버튼을 눌러 4종의 AI 자동 전략과 정면 대결하는 **블라인드 투자 게임 모드**와 **날짜 연동 역사적 이벤트 뉴스 티커**를 결합한다.

### 목표 (In Scope)
1. **역사적 금융 이벤트 뉴스 티커 (`GET /api/events` + `NewsTickerBar`)**:
   - 1929년 대공황부터 2025년 딥시크·관세 쇼크까지 미국·한국·글로벌 주요 증시 사건 45건 이상을 날짜별로 정제해 제공한다.
   - 리플레이 현재 날짜 이하(`event.date <= currentDateStr`)의 사건만 점진 공개해 **미래 스포일러를 원천 차단**한다.
   - 사건 날짜를 통과할 때 상단 뉴스 티커가 `BREAKING` 플래시와 영향도 배지(`폭락`·`호재`·`거시`·`위기`)로 속보를 표시하며, 클릭 시 현재 시점까지 지나온 역사 속보 타임라인 팝오버를 열람할 수 있다.
2. **미래 블라인드 수동 매매 vs 4종 AI 실시간 대결 (`ManualGameEngine` + `GameModePanel`)**:
   - **시나리오 프리셋 5종**: `2008 리먼 쇼크 생존기`, `2020 코로나 폭락 & 반등`, `2000 닷컴 버블 붕괴`, `1997 IMF 외환위기`, `현재 차트 구간 커스텀 대결`.
   - **완전 블라인드**: 게임 시작 시 메인 차트 미래 숨김 + 하단 미니맵 스포일러 가림막 자동 강제 활성화.
   - **공정 자금 동기화**: 게임 시작 시 `POST /api/simulate`로 4종 AI 전략(`lump_sum`, `dca`, `dip_buy`, `ma_weighted`)을 계산하고, 플레이어는 AI와 **정확히 동일한 초기 시드 + 동일 정기 입금일 스케줄**을 적용받아 매 순간 공정한 1:4 대결을 펼친다.
   - **즉각적인 수동 매매 UI & 단축키**:
     - 매수: `25%` / `50%(B)` / `100%(Shift+B)` (현재 형성 중인 실시간 가격으로 체결)
     - 매도: `25%` / `50%(S)` / `전량(Shift+S)` (실현 손익과 함께 현금 회수)
     - 메인 차트에 플레이어의 **`▲ 내 매수`**(시안) · **`▼ 내 매도`**(마젠타) 마커 실시간 표시.
   - **실시간 VS AI 순위표**: 플레이어 현재 평가자산·수익률·평균단가·보유 현금과 함께 4종 AI 전략의 현재 날짜 기준 평가자산·수익률 랭킹(1~5위)을 실시간 표시한다.
3. **5자 대결 확장 결말 모달 (`EndingModal` 확장)**:
   - 게임 종료(`onRangeEnd`) 또는 `[🏁 대결 종료 & 성적표]` 클릭 시, **`🎮 나의 수동 매매`**를 포함한 **5자 통합 랭킹표**와 **5개 자산 성장 곡선 SVG**(플레이어 곡선 강조)를 표시하고, AI 대결 전용 등급·칭호(예: *"월스트리트의 전설 (AI 전승)"*, *"인간 지능의 승리"*, *"AI에 패배한 개미"*)를 부여한다.

---

## 2. REST API 계약 (`GET /api/events`)

### 요청
- `GET /api/events?start=YYYY-MM-DD&end=YYYY-MM-DD&market=US|KR`
  - `start`, `end`: 선택 필터(지정 시 해당 기간 이벤트만 반환)
  - `market`: 선택 필터(`US` 지정 시 `US`+`GLOBAL`, `KR` 지정 시 `KR`+`GLOBAL`, 미지정 시 전체)

### 응답 (`200 OK`)
```json
{
  "events": [
    {
      "date": "2008-09-15",
      "title": "리먼 브라더스 파산 보호 신청",
      "summary": "미국 4위 투자은행 리먼 브라더스가 파산하며 글로벌 금융위기가 본격화되었습니다.",
      "impact": "crash",
      "market": "US"
    }
  ]
}
```

---

## 3. 프론트엔드 모듈 구조

- `frontend/src/engine/manualGameEngine.ts`:
  - 순수 TypeScript 상태 머신 (UI 비의존, 단위 테스트 가능).
  - AI 타임라인의 `deposited` 증가분으로부터 입금 스케줄을 추출해 `advanceToDate(dateStr, livePrice)` 호출 시 미지급 입금을 정확히 1회만 플레이어 현금에 적립.
  - `buyFraction(ratio, timeSec, dateStr, price)` / `sellFraction(ratio, timeSec, dateStr, price)` (소수 좌수 체결, 평균매입단가·실현손익·음수 현금 방지 불변식 보장).
  - `recordSnapshot(dateStr, price)`로 플레이어의 일별 자산 곡선·최대 낙폭(MDD) 추적.
  - `buildPlayerBattleSummary(...)`로 AI 4종과 합쳐진 5자 랭킹 및 배틀 전용 `EndingCard` 생성.
- `frontend/src/components/NewsTickerBar.tsx`:
  - 현재 날짜 이하(`event.date <= currentDateStr`) 속보 표시, 최근 통과 사건 플래시 효과, 지나온 역사 뉴스 리스트 드롭다운.
- `frontend/src/components/GameModePanel.tsx`:
  - 우측 도킹 패널에 `🎮 게임 대결` 모드로 결합 (시나리오 선택 + 매수/매도 터미널 + 실시간 VS AI 5자 순위표 + 매매 로그).
- `frontend/src/components/EndingModal.tsx`:
  - 기존 4종 자동 전략 결말 모달에 선택적 `playerBattle` 결과를 수용해 5자 비교 곡선·5자 랭킹·배틀 칭호 지원.
- `frontend/src/components/OverviewMinimap.tsx`:
  - `forceSpoilerHide?: boolean` 지원으로 블라인드 게임 중 미래 미니맵 자동 차단.
