# What-If Invest — Phase 1: Historical Chart Time-Machine 설계 스펙

- **작성일**: 2026-11-22
- **상태**: Draft (사용자 검토 대기)
- **프로젝트 경로**: `C:\Users\cmksc\orca\projects\what-if-invest`
- **범위**: 전체 3단계 제품 로드맵 중 **Phase 1 (역사적 차트 타임머신 코어)** 상세 설계 및 Phase 2~3 확장 인터페이스 정의

---

## 1. 제품 비전 및 3단계 로드맵

**What-If Invest**는 과거 금융 시장 데이터를 영상처럼 생생하게 되감아 보며 포트폴리오와 매매 전략을 실험하는 **게임형 투자 타임머신 시뮬레이터**입니다.

복잡한 시스템을 안전하고 점진적으로 구축하기 위해 3개의 독립된 단계로 분해합니다. 각 단계는 자체 스펙 → 구현 계획 → 검증 사이클을 거치며, Phase 1은 Phase 2~3이 엔진을 재작성하지 않고 바로 결합될 수 있는 명확한 경계(Event Hooks & Time Axis Contract)를 제공합니다.

| 단계 | 서브프로젝트 | 핵심 산출물 |
| :--- | :--- | :--- |
| **Phase 1 (본 스펙)** | **차트 타임머신 코어** | 3계층 데이터 파이프라인(로컬 CSV/Parquet > 무료 1시간봉 > 초장기 일봉 OHLC 보간), 트레이딩 터미널 UI, 전체 역사 타임라인(클릭 이동 + 시작~종료일 지정), 미래 숨김 · 휴장 스킵 · `1초=6장중시간` 60fps 리플레이 엔진 |
| **Phase 2 (후속)** | **투자 전략 시뮬레이터** | 멀티 종목/지수 포트폴리오 비중, 거치식·정기 적립식(DCA)·고점 대비 하락률 분할매수(Dip-Buy)·이평선/이격도 가중 분할매수·구간 분할 전략 엔진, 차트 위 매수/매도 마커 및 실시간 자산·MDD HUD |
| **Phase 3 (후속)** | **게임 모드 & 엔딩 리포트** | 미래 블라인드 수동 매수/매도 플레이(자동 전략 AI와 실시간 대결), 날짜 연동 역사적 이벤트 뉴스 티커, 종료 시점 게임형 결말(Ending) 카드(등급·칭호·CAGR·MDD) 및 전략별 "What-If 비교 성적표" |

---

## 2. Phase 1 목표 및 비목표

### 목표 (In Scope)
1. **초장기 전체 차트 조회**: S&P 500(1927~), NASDAQ 종합(1971~), NASDAQ 100(1985~), KOSPI(1980~) 프리셋과 임의 미국/한국 종목·ETF 티커(`SPY`, `AAPL`, `005930.KS` 등)의 가장 옛날부터 현재까지 전체 일봉 차트를 즉시 표시한다.
2. **특정 날짜 클릭 & 구간 지정**: 전체 역사 차트에서 임의의 날짜를 클릭해 즉시 해당 시점으로 이동하고, `시작일 ~ 종료일` 재생 구간을 지정할 수 있다.
3. **몰입형 타임머신 리플레이**:
   - 시작 시점 직전 60거래일 문맥만 표시하고, **현재 재생 시점 이후의 미래 차트는 메인 차트에서 완전히 숨긴다.**
   - **야간·주말 휴장 시간을 자동 스킵**해 차트가 멈추지 않고 계속 움직인다.
   - 기본 재생 속도는 **1초 = 6 장중시간(≈ 1거래일/초)**이며, `1h/s`~`1달/s` 배속 조절, 일시정지, 봉 단위 이동, 캔들/라인 전환을 지원한다.
4. **3계층 데이터 파이프라인 & 로컬 파일 확장**: 로컬 CSV/Parquet 업로드를 최우선 적용하고, 무료 실제 1시간봉(Dukascopy 2011~, Yahoo 최근 2년)과 초장기 일봉 OHLC 결정론적 보간을 날짜별로 자동 조합·캐시한다.
5. **트레이딩 터미널 레이아웃**: 다크 테마 기반, 메인 리플레이 차트가 뷰포트 높이의 약 75~80%를 차지하는 프로 트레이딩 프로그램 스타일의 UI를 구현한다.

### 비목표 (Out of Scope for Phase 1)
- 적립식/분할매수 수익률 계산 및 포트폴리오 주문 체결 로직 (Phase 2)
- 수동 매수/매도 버튼, 역사적 이벤트 티커, 게임형 결말 카드 (Phase 3)
- 멀티 차트 동시 분할 화면 렌더링 (Phase 2에서 멀티 심볼 포트폴리오와 함께 도입; 단, Phase 1 엔진의 타임스탬프·이벤트 계약은 멀티 심볼 확장을 수용하도록 설계)
- 원격 클라우드 배포 및 사용자 인증 (로컬 웹 앱으로 실행)

---

## 3. 시스템 아키텍처

```text
┌────────────────────────────────────────────────────────────────────┐
│ Frontend (React + Vite + TypeScript + TradingView Lightweight)     │
│                                                                    │
│  [Trading Terminal UI] ◄──► [ReplayEngine (순수 TS 상태머신)]       │
│   - TopBar / SymbolPicker     - 60fps requestAnimationFrame 루프   │
│   - MainReplayChart (~80%)    - 휴장 스킵 시간 커서 & 봉 내 보간    │
│   - PlaybackControls          - 청크 백그라운드 프리페치            │
│   - OverviewMinimap           - Phase 2~3 훅: onBarClose/End       │
└───────────────────────────────┬────────────────────────────────────┘
                                │ HTTP JSON (localhost:8000)
┌───────────────────────────────▼────────────────────────────────────┐
│ Backend (Python 3.14 + FastAPI + Pandas/PyArrow)                   │
│                                                                    │
│  [REST API Layer] (/api/symbols, /overview, /replay-bars, /upload) │
│        │                                                           │
│  [MarketDataResolver] (3계층 병합 + 구간 출처 태깅 + 스케일 정렬)   │
│   ├── LocalFileProvider  (data/local/{symbol}/ — 1순위)            │
│   ├── DukascopyProvider  (미국 지수 1h, 2011~ — 2순위)             │
│   ├── YahooProvider      (초장기 일봉 + 최근 2년 1h — 2~3순위)     │
│   ├── StooqProvider      (KOSPI 1980~ 일봉 — 3순위)                │
│   └── OhlcInterpolator   (일봉 → 결정론적 6개 1시간봉 분해)         │
│        │                                                           │
│  [ParquetCacheStore] (data/cache/daily/, data/cache/hourly/)       │
└────────────────────────────────────────────────────────────────────┘
```

### 디렉터리 구조
```text
what-if-invest/
├── backend/
│   ├── pyproject.toml
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── models.py                # Pydantic 응답/요청 스키마
│   │   ├── providers/
│   │   │   ├── base.py              # DataProvider 추상 인터페이스
│   │   │   ├── presets.py           # 기본 프리셋 정의 (^GSPC, ^IXIC, ^NDX, ^KS11)
│   │   │   ├── local_file.py        # CSV/Parquet 파싱·검증·조회
│   │   │   ├── yahoo.py             # yfinance 일봉·1시간봉 어댑터
│   │   │   ├── stooq.py             # Stooq CSV 일봉 어댑터 (KOSPI 1980~)
│   │   │   └── dukascopy.py         # Dukascopy .bi5(LZMA) 연도별 지연 수집기
│   │   ├── services/
│   │   │   ├── interpolator.py      # 결정론적 일봉 OHLC → 6개 1시간봉 변환기
│   │   │   └── resolver.py          # 3계층 병합 + 청크 슬라이싱 + 캐시 오케스트레이션
│   │   ├── storage/
│   │   │   └── cache.py             # Parquet 읽기/쓰기 및 파일명 정규화
│   │   └── api/
│   │       └── routes.py            # FastAPI 라우터
│   └── tests/
├── frontend/
│   ├── package.json
│   ├── vite.config.ts
│   ├── src/
│   │   ├── api/
│   │   │   └── client.ts            # 백엔드 REST 클라이언트 및 타입
│   │   ├── engine/
│   │   │   ├── types.ts             # Bar, ReplayState, ReplayHooks (Phase 2~3 계약)
│   │   │   └── replayEngine.ts      # 순수 TS 리플레이 엔진 (UI 비의존)
│   │   ├── components/
│   │   │   ├── TopBar.tsx           # 프리셋·티커 검색·CSV 업로드·시계·출처 배지
│   │   │   ├── MainReplayChart.tsx  # Lightweight Charts 몰입형 차트 (캔들/라인)
│   │   │   ├── PlaybackBar.tsx      # 재생/일시정지/스텝/배속/구간 진행률
│   │   │   ├── OverviewMinimap.tsx  # 초장기 전체 차트 + 클릭 점프 + 범위 선택 + 스포일러 토글
│   │   │   └── UploadModal.tsx      # 로컬 CSV/Parquet 업로드 다이얼로그
│   │   ├── App.tsx
│   │   └── main.tsx
│   └── tests/
├── data/                            # 런타임 데이터 (gitignored)
│   ├── cache/
│   │   ├── daily/
│   │   └── hourly/
│   └── local/
├── scripts/
│   └── dev.ps1                      # 백엔드 + 프론트엔드 원클릭 실행 스크립트
└── docs/
    └── superpowers/specs/
```

---

## 4. 데이터 파이프라인 상세 설계

### 4.1 기본 프리셋 및 지원 심볼

| 심볼 ID | 표시명 | 시장 시간대 | 일봉 소스 (전체 개요) | 실제 1시간봉 소스 (로컬 없을 때) |
| :--- | :--- | :--- | :--- | :--- |
| `^GSPC` | S&P 500 | `America/New_York` | Yahoo `^GSPC` (1927-12~) | Dukascopy `usa500idxusd` (2011-09~) → 폴백 Yahoo 1h (최근 2년) |
| `^IXIC` | NASDAQ 종합 | `America/New_York` | Yahoo `^IXIC` (1971-02~) | Yahoo `^IXIC` 1h (최근 2년) |
| `^NDX` | NASDAQ 100 | `America/New_York` | Yahoo `^NDX` (1985-10~) | Dukascopy `usatechidxusd` (2011-09~) → 폴백 Yahoo 1h (최근 2년) |
| `^KS11` | KOSPI | `Asia/Seoul` | Stooq `^kospi` (1980-01~) + 최신분 Yahoo `^KS11` 병합 | Yahoo `^KS11` 1h (최근 2년) |
| 임의 티커 | 예: `SPY`, `AAPL`, `005930.KS` | `.KS`/`.KQ`는 `Asia/Seoul`, 그 외 `America/New_York` | Yahoo Finance 전체 일봉 | Yahoo Finance 1h (최근 2년) |

### 4.2 3계층 우선순위 병합 규칙 (`MarketDataResolver`)

요청된 날짜 구간 `[start, end]`의 1시간봉 시퀀스를 생성할 때 **거래일(trading date) 단위로 아래 우선순위를 적용**한다.

1. **1순위 — `local` (로컬 CSV/Parquet)**:
   - `data/local/{safe_symbol}/`에 해당 날짜의 시간봉이 존재하면 그대로 사용 (`source: "local"`).
   - 로컬 파일이 일봉 해상도라면 3순위 일봉 원본을 대체한 뒤 보간한다 (`source: "local_interpolated"`).
2. **2순위 — 무료 실제 1시간봉**:
   - **Dukascopy (`source: "dukascopy"`)**: `^GSPC`, `^NDX`의 2011-09 이후 구간에 적용.
     - **연도별 지연 수집(Lazy Fetch)**: 전체 15년치를 한 번에 받지 않고 요청된 구간에 포함된 연도만 Dukascopy 공개 피드에서 받아 `data/cache/hourly/dukascopy/{safe_symbol}_{year}.parquet`에 캐시한다.
     - **정규장 필터링**: 미국 정규장 시간(`09:30~15:59 America/New_York`) 1시간봉만 추출해 휴장 시간/야간 스프레드 노이즈를 제거한다.
     - **현물 레벨 정렬**: CFD 가격과 현물 지수의 미세한 괴리로 구간 경계에서 가격이 튀는 것을 막기 위해, 각 거래일의 Dukascopy 1시간봉 O/H/L/C에 `현물 일봉 종가 / Dukascopy 당일 마지막 정규장 종가` 비율을 곱해 정규화한다.
   - **Yahoo 1h (`source: "yahoo_1h"`)**: Dukascopy 미지원 종목(`^IXIC`, `^KS11`, 임의 티커) 또는 Dukascopy 장애/미보유 구간 중 최근 ~730일 구간에 적용.
3. **3순위 — `interpolated` (초장기 일봉 OHLC 결정론적 보간)**:
   - 1~2순위 데이터가 없는 모든 과거 거래일에 적용한다.

### 4.3 결정론적 일봉 → 6개 1시간봉 보간 알고리즘 (`OhlcInterpolator`)

- **장중 시간 슬롯**:
  - 미국 시장: `09:30, 10:30, 11:30, 12:30, 13:30, 14:30` (`America/New_York`)
  - 한국 시장: `09:00, 10:00, 11:00, 12:00, 13:00, 14:00` (`Asia/Seoul`)
  - 모든 타임스탬프는 UTC Unix 초(`int`)로 변환해 저장·전송한다.
- **불변식 (Invariants)**:
  일봉 `(O, H, L, C, V)`로부터 생성된 6개 1시간봉 `b[0..5]`는 반드시 아래 조건을 모두 만족해야 한다.
  1. `b[0].open == O`
  2. `b[5].close == C`
  3. `max(b[i].high) == H` (정확히 일치)
  4. `min(b[i].low) == L` (정확히 일치)
  5. 모든 `i`에 대해 `b[i].low <= min(b[i].open, b[i].close) <= max(b[i].open, b[i].close) <= b[i].high`
  6. 모든 `i >= 1`에 대해 `b[i].open == b[i-1].close` (장중 연속성)
  7. `sum(b[i].volume) == V` (거래량이 있을 때 U자형 장중 거래량 가중 분배: 시가·종가 시간대 높음)
- **결정론적 경로 생성**:
  - `seed = sha256(f"{symbol}:{YYYY-MM-DD}")` 기반 PRNG 사용 → 같은 날짜를 몇 번 재생해도 완전히 동일한 차트가 나온다.
  - 양봉(`C >= O`)은 저점 슬롯이 고점 슬롯보다 먼저 오도록(`O → L → H → C`), 음봉(`C < O`)은 고점 슬롯이 저점 슬롯보다 먼저 오도록(`O → H → L → C`) 기본 방향을 정하되, 극값 발생 봉 인덱스를 PRNG로 `[1..2]` / `[3..4]` 범위에서 선택해 기계적인 반복감을 없앤다.

### 4.4 로컬 CSV/Parquet 업로드 스키마

- 지원 확장자: `.csv`, `.parquet` (최대 50MB)
- 컬럼 매핑 (대소문자·공백 무시):
  - 시각: `timestamp`, `datetime`, `date`, `time`
  - 시/고/저/종: `open`/`o`, `high`/`h`, `low`/`l`, `close`/`c`
  - 거래량(선택): `volume`/`vol`/`v` (누락 시 `0`)
- 해상도 자동 판별: 연속 행 간 중앙 시간 간격이 `12시간 미만`이면 `hourly`(1시간 단위 리샘플링 또는 유지), `12시간 이상`이면 `daily`로 분류해 `data/local/{safe_symbol}/`에 정규화된 Parquet으로 저장한다.
- 검증 실패(필수 컬럼 누락, 파싱 불가 날짜, 음수 가격, `high < low`) 시 구체적인 행/컬럼 사유와 함께 HTTP `422`를 반환한다.

### 4.5 캐싱 정책

- 일봉 캐시(`data/cache/daily/{safe_symbol}.parquet`): 마지막 저장 날짜가 오늘(시장 기준 직전 거래일)보다 오래되었으면 최근 구간만 증분 조회해 병합 저장한다.
- 시간봉 캐시(`data/cache/hourly/{provider}/{safe_symbol}_{year}.parquet`): 과거 완료 연도는 영구 캐시(재요청 안 함), 현재 진행 중인 연도만 24시간 TTL로 갱신한다.

---

## 5. REST API 계약

모든 엔드포인트는 `/api` 접두사를 사용하며 JSON을 반환한다.

### 5.1 `GET /api/symbols`
프리셋 + 로컬에 등록된 커스텀 심볼 목록 반환.
```json
{
  "symbols": [
    {
      "symbol": "^GSPC",
      "name": "S&P 500",
      "market": "US",
      "timezone": "America/New_York",
      "is_preset": true,
      "has_local_data": false,
      "min_date": "1927-12-30",
      "max_date": "2026-11-20"
    }
  ]
}
```
*(최초 실행 시 아직 캐시되지 않은 프리셋은 알려진 시작 연도 메타데이터를 즉시 반환하고, `overview` 호출 시 실데이터를 수집한다.)*

### 5.2 `GET /api/symbols/{symbol}/overview`
전체 역사 일봉 차트 데이터 반환. 임의 티커(`AAPL`, `005930.KS` 등)도 이 엔드포인트로 조회 가능하다.
```json
{
  "symbol": "^GSPC",
  "name": "S&P 500",
  "timezone": "America/New_York",
  "min_date": "1927-12-30",
  "max_date": "2026-11-20",
  "bars": [
    { "time": "1927-12-30", "open": 17.66, "high": 17.66, "low": 17.66, "close": 17.66, "volume": 0 }
  ],
  "coverage": [
    { "from": "1927-12-30", "to": "2011-09-16", "source": "interpolated" },
    { "from": "2011-09-19", "to": "2026-11-20", "source": "dukascopy" }
  ]
}
```

### 5.3 `GET /api/symbols/{symbol}/replay-bars`
리플레이용 1시간봉 청크 조회.
- **Query Params**:
  - `start` (required, `YYYY-MM-DD`): 리플레이 시작일
  - `end` (optional, `YYYY-MM-DD`, 기본값 = 심볼 최신일): 리플레이 종료일
  - `context_days` (optional, `int`, 기본 `60`, 범위 `0~250`): 최초 청크(`cursor` 미지정 시)에 `start` 직전 문맥으로 포함할 거래일 수
  - `cursor` (optional, `YYYY-MM-DD`): 다음 청크 시작 거래일 (이전 응답의 `next_cursor`). 청크 경계는 항상 거래일 단위로 절단해 같은 날의 봉이 쪼개지거나 중복되지 않도록 보장한다.
  - `limit_bars` (optional, `int`, 기본 `1500`, 최대 `3000`): 청크당 최대 1시간봉 수 목표치 (거래일 경계 정렬로 인해 마지막 거래일 전체를 포함할 수 있음, 약 1년 ≈ 1,500봉)
- **Response (`200`)**:
```json
{
  "symbol": "^GSPC",
  "timezone": "America/New_York",
  "replay_start_time": 1221485400,
  "bars": [
    {
      "time": 1221485400,
      "open": 1251.70,
      "high": 1252.10,
      "low": 1230.40,
      "close": 1235.20,
      "volume": 850000000,
      "source": "interpolated",
      "is_context": false
    }
  ],
  "next_cursor": "2009-09-15",
  "has_more": true
}
```

### 5.4 `POST /api/symbols/{symbol}/upload`
`multipart/form-data`로 CSV/Parquet 파일 업로드 (`file` 필드).
- **Response (`200`)**:
```json
{
  "symbol": "^GSPC",
  "granularity": "hourly",
  "rows_imported": 14280,
  "from_date": "2015-01-02",
  "to_date": "2024-12-31"
}
```

### 5.5 오류 응답 규격
모든 오류는 `{ "detail": "한국어 상세 사유", "code": "SYMBOL_NOT_FOUND | INVALID_DATE_RANGE | INVALID_FILE_SCHEMA | UPSTREAM_UNAVAILABLE" }` 형식으로 반환한다.
- `400`: `start > end` 등 잘못된 쿼리 파라미터
- `404`: 존재하지 않는 티커이거나 거래 데이터가 전혀 없음
- `422`: 업로드 파일 포맷/컬럼/값 검증 실패
- `502`: 모든 외부 데이터 소스 접근 실패 (로컬 캐시도 없을 때)

---

## 6. 프론트엔드 리플레이 엔진 & 트레이딩 터미널 UI 설계

### 6.1 트레이딩 터미널 레이아웃 (뷰포트 100vh 고정)

다크 테마(`#0b0e14` 배경, `#131722` 패널, 상승 `#26a69a` / 하락 `#ef5350`, 모노스페이스 숫자 폰트 `tabular-nums`)로 프로 트레이딩 플랫폼 감성을 구현한다.

1. **상단 헤더 바 (~44px)**:
   - 좌측: 프리셋 탭(`S&P 500`, `NASDAQ`, `NASDAQ 100`, `KOSPI`) + 티커 직접 입력 창 + `[CSV/Parquet 업로드]` 버튼
   - 중앙: **현재 시뮬레이션 시각 시계** (`2008-09-15 11:30 ET`) + **현재가 · 당일 대비 등락률** (큰 숫자)
   - 우측: 데이터 출처 배지 (`로컬 데이터` / `실제 1h · Dukascopy` / `실제 1h · Yahoo` / `일봉 보간 · OHLC`) + 차트 타입 토글(`캔들` / `라인`)
2. **메인 몰입형 리플레이 차트 (뷰포트 높이의 ~75~80%, `flex: 1`)**:
   - TradingView `lightweight-charts` v5 사용.
   - 초기 로드 시 `context` 구간(시작일 직전 60거래일)까지만 `series.setData()`로 주입. **시작일 이후 미래 봉은 차트 인스턴스에 아예 넣지 않아** 줌아웃/스크롤을 해도 미래가 노출되지 않는다.
   - 재생이 진행되면 현재 시각에 맞춰 `series.update()`로 오른쪽 끝 봉이 실시간으로 자라나고 확정되며, 뷰포트가 자동 추적(Auto-follow)한다. 사용자가 과거를 둘러보기 위해 왼쪽으로 드래그하면 자동 추적이 일시 해제되고 `[현재 시점으로 복귀]` 버튼이 뜬다.
   - *(Phase 2~3 예약)*: 우측 접이식 도킹 사이드바 슬롯(Phase 1에서는 숨김 유지 → 차트 가로폭 100% 확보).
3. **재생 컨트롤 바 (~48px)**:
   - `[▶ 재생 / ⏸ 일시정지]` (`Space`), `[◀ 1봉 뒤로]` / `[▶ 1봉 앞으로]` (`←`/`→`), `[↺ 시작점으로]`
   - 속도 선택: `[1h/s]` `[3h/s]` **`[6h/s]`(기본)** `[12h/s]` `[1주/s]` `[1달/s]` + 미세 조절 슬라이더(`0.5h/s ~ 180h/s`)
   - 시작일 / 종료일 날짜 입력기 + 현재 구간 진행률 바 (`start → current → end`)
4. **하단 전체 역사 타임라인 미니맵 (~110px, 접기/펼치기 가능)**:
   - 가장 옛날(예: 1927년) ~ 현재까지 전체 일봉 라인/에어리어 차트.
   - **단일 클릭**: 클릭한 날짜를 새 `start`로 설정하고 즉시 해당 시점으로 점프해 **자동으로 `6h/s` 재생을 시작**한다 (`클릭 시 자동 재생` 토글 기본 ON, 끄면 일시정지 상태로 대기).
   - **Shift+드래그 또는 날짜 입력**: `start ~ end` 시뮬레이션 구간 하이라이트.
   - **스포일러 방지 토글**: 켜면 미니맵에서도 현재 재생 시점 이후 구간을 반투명 가림막(블러)으로 숨겨 완전한 블라인드 타임머신 체험 가능.

### 6.2 `ReplayEngine` 설계 (순수 TypeScript + Phase 2~3 계약)

React 렌더링 사이클과 완전히 분리된 순수 클래스로 구현해 60fps 성능과 단위 테스트 용이성, 그리고 Phase 2~3 확장을 보장한다.

```ts
export type DataSourceTag = 'local' | 'local_interpolated' | 'dukascopy' | 'yahoo_1h' | 'interpolated';

export interface ReplayBar {
  time: number;          // UTC Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  source: DataSourceTag;
  isContext: boolean;
}

export interface ReplayHooks {
  /** 60fps 매 프레임 현재 형성 중인 봉 업데이트 (차트 series.update() 구동) */
  onBarUpdate?: (formingBar: ReplayBar, progress: number) => void;
  /** 1시간봉 1개가 최종 확정될 때 1회 호출 (Phase 2 전략 시뮬레이터 · Phase 3 수동 매매 구독 지점) */
  onBarClose?: (closedBar: ReplayBar, index: number) => void;
  /** 시작일~종료일 구간 끝에 도달했을 때 1회 호출 (Phase 3 게임형 엔딩 리포트 트리거) */
  onRangeEnd?: (lastBar: ReplayBar) => void;
  /** 버퍼 잔여 봉이 임계치 이하로 떨어졌을 때 다음 청크 요청 */
  onNeedMoreBars?: () => void;
}
```

- **시간 전진 규칙 (`tick(deltaMs)`)**:
  - `barsToAdvance = (deltaMs / 1000) * speedHoursPerSec` (기본 `speedHoursPerSec = 6`).
  - `subProgress += barsToAdvance`:
    - `subProgress >= 1.0`일 때마다 현재 봉을 완성 확정(`onBarClose`)하고 `currentIndex++`, `subProgress -= 1.0`.
    - `speedHoursPerSec <= 12`이면 형성 중인 현재 봉의 `subProgress ∈ [0, 1)`에 따라 `open → extreme1 → extreme2 → close` 보간 가격을 계산해 `onBarUpdate(formingBar)`로 넘겨 **봉이 살아 움직이며 꼬리와 몸통을 그리는 연출**을 구현한다.
    - `speedHoursPerSec > 12`이면 고배속 프레임 드롭 없이 확정 봉 단위로 빠르게 전진한다.
  - 잔여 버퍼(`bars.length - currentIndex`)가 `200`봉 이하이고 `hasMore === true`이면 `onNeedMoreBars()`를 1회 호출해 백그라운드에서 다음 청크를 `appendBars()`로 매끄럽게 이어 붙인다.
  - `end` 시각(또는 마지막 가용 봉)에 도달하면 자동 일시정지 후 `onRangeEnd()`를 발행한다.

---

## 7. 에러 핸들링 및 회복탄력성

1. **외부 데이터 폴백 체인**:
   - Dukascopy 연도 다운로드 실패/타임아웃(8초 제한) → 해당 구간은 즉시 Yahoo 1h(최근 2년) 또는 일봉 OHLC 보간으로 폴백. 로그는 남기되 사용자 재생은 멈추지 않는다.
   - KOSPI Stooq 장애 시 → Yahoo `^KS11`(1996~)으로 폴백하고, 상단에 안내 토스트 표시.
2. **프론트엔드 프리페치 지연 대응**:
   - 네트워크가 느려 청크 끝에 도달하기 전 다음 청크가 도착하지 않으면, 엔진을 잠시 `buffering` 상태로 일시 대기시키고 미세 스피너 표시 후 응답 도착 즉시 자동 재개한다.
3. **데이터 정합성 방어**:
   - 결측/NaN/중복 타임스탬프 행은 Provider 계층에서 정규화·제거하고 엄격한 오름차순(`time[i] < time[i+1]`)을 보장한다 (`lightweight-charts` 크래시 원천 차단).

---

## 8. 테스트 및 검증 전략

### 백엔드 (`pytest`)
1. **보간기 불변식 테스트 (`test_interpolator.py`)**:
   - 양봉·음봉·도지(`O == C`)·무변동(`H == L`) 엣지 케이스 모두에서 `first.open == O`, `last.close == C`, `max(high) == H`, `min(low) == L`, 장중 연속성, 거래량 합계 보존, 동일 날짜 결정론적 재현성 검증.
2. **3계층 병합 우선순위 테스트 (`test_resolver.py`)**:
   - Mock providers로 `local > dukascopy > yahoo_1h > interpolated` 덮어쓰기 규칙, Dukascopy 현물 종가 스케일 정렬, 중복 타임스탬프 제거, 청크 커서 페이지네이션 검증.
3. **로컬 파일 업로더 테스트 (`test_local_file.py`)**:
   - 다양한 컬럼 별칭 CSV 및 Parquet 정상 파싱, 일봉 vs 시간봉 자동 판별, 누락 컬럼/잘못된 날짜/음수 가격에 대한 `422` 거부 검증.
4. **API 통합 테스트 (`test_api.py`)**:
   - FastAPI `TestClient`로 `/api/symbols`, `/overview`, `/replay-bars`, `/upload` 정상 및 `400`/`404`/`422` 오류 응답 검증.

### 프론트엔드 (`vitest`)
1. **`ReplayEngine` 단위 테스트 (`replayEngine.test.ts`)**:
   - `6h/s`로 `1000ms` 경과 시 정확히 6개 봉 확정(`onBarClose` 6회 호출).
   - `subProgress` 구간별 형성 봉 OHLC 단조성(`low <= close <= high`) 검증.
   - `seekTo()` 호출 시 미래 봉 미노출 상태 초기화, `pause()`/`resume()`, `stepForward()`/`stepBackward()`.
   - 종료 봉 도달 시 `onRangeEnd` 1회 호출 및 상태 `ended` 전환.
   - 잔여 봉 ≤ 200 시 `onNeedMoreBars` 중복 없이 1회 트리거 및 `appendBars()` 후 연속 재생.

### 실동작 E2E 검증 체크리스트
- [ ] `scripts/dev.ps1` 실행 후 브라우저에서 다크 트레이딩 터미널 로드 (메인 차트 ~80% 높이 확인).
- [ ] S&P 500(1927~), NASDAQ 종합(1971~), NASDAQ 100(1985~), KOSPI(1980~) 전체 차트 정상 표시.
- [ ] 임의 티커(`AAPL`, `005930.KS`) 검색 및 로드 동작 확인.
- [ ] 전체 역사 미니맵에서 `2008-09-15` 클릭 → 미래 차트 숨김 확인 → 재생 버튼 클릭 시 `1초=6장중시간`으로 부드럽게 진행 확인.
- [ ] `2020-03-09` 등 Dukascopy/Yahoo 실제 1시간봉 구간에서 출처 배지 자동 전환 확인.
- [ ] 샘플 CSV 업로드 후 해당 구간이 `로컬 데이터` 출처로 최우선 반영되는지 확인.
