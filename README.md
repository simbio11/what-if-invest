# What-If Invest

과거 금융 차트를 영상처럼 되감아 보며 포트폴리오와 분할매수 전략을 실험하는 로컬 웹 시뮬레이터입니다.

## Phase 1 기능 (차트 타임머신 코어)
- 초장기 전체 차트 조회: S&P 500 (`^GSPC`, 1927~), NASDAQ 종합 (`^IXIC`, 1971~), NASDAQ 100 (`^NDX`, 1985~), KOSPI (`^KS11`, 1980~) + 임의 미국/한국 티커(`AAPL`, `005930.KS` 등)
- 3계층 데이터 우선순위: 로컬 CSV/Parquet 업로드 > 무료 실제 1시간봉(Dukascopy 2011~, Yahoo 최근 2년) > 초장기 일봉 OHLC 결정론적 보간
- 트레이딩 터미널 UI: 메인 차트 풀뷰, 미래 숨김, 야간/주말 휴장 스킵, `1H / 4H / 1D / 1W` 타임프레임 전환, 기본 `1초 = 6장중시간` 60fps 리플레이, 전체 역사 미니맵 클릭 점프

## Phase 2 기능 (포트폴리오 & 4종 전략 시뮬레이터)
- 멀티 종목 포트폴리오(1~10개, 비중 합 100%) + 미국/한국 휴장일 정렬(`ffill` 평가 · 개장일 체결)
- 동일 총 투입금 기준 4종 자동 전략 동시 비교: **정기 적립식(DCA)** · **거치식(Lump Sum)** · **고점 대비 하락 분할매수** · **이평선 가중 분할매수**
- `320px` 우측 시뮬레이터 도킹 패널(전략 설정 · 실시간 60fps 자산 HUD), `lightweight-charts` v5 실시간 매수 마커(미래 스포일러 차단), `S~D` 게임형 결말 모달 & 4종 비교 성적표

## Phase 3 기능 (블라인드 게임 대결 & 역사적 뉴스 티커)
- 날짜 연동 **역사적 시장 속보 뉴스 티커** (`GET /api/events`, 1929~2025년 주요 사건 50여 건, 미래 뉴스 완전 숨김)
- **미래 블라인드 수동 매매 vs AI 4종 대결**: 4종 역사적 챌린지 시나리오(2008 리먼 · 2020 코로나 · 2000 닷컴 · 1997 IMF) 및 커스텀 구간, 미니맵 스포일러 자동 잠금, 실시간 매수/매도 버튼 및 단축키(`B`/`S`), 실시간 VS AI 5자 순위표, 종료 시 5자 통합 결말 성적표

## 라이브 웹 접속 (배포 버전)
로컬 서버 없이 브라우저에서 바로 열 수 있습니다:
- **URL**: https://what-if-invest.cmkschcmksch.workers.dev

## 실행 방법 (로컬 개발)
```powershell
.\scripts\dev.ps1
```
브라우저에서 `http://localhost:5173`을 엽니다.

## 재배포 방법 (Cloudflare Workers)
```powershell
cd frontend; npm run build
cd ..\worker; wrangler deploy
```

## 테스트 실행
```powershell
cd backend; .venv\Scripts\python.exe -m pytest -v
cd frontend; npm test; npm run build
```
