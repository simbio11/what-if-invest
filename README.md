# What-If Invest

과거 금융 차트를 영상처럼 되감아 보며 포트폴리오와 분할매수 전략을 실험하는 로컬 웹 시뮬레이터입니다.

## Phase 1 기능 (차트 타임머신 코어)
- 초장기 전체 차트 조회: S&P 500 (`^GSPC`, 1927~), NASDAQ 종합 (`^IXIC`, 1971~), NASDAQ 100 (`^NDX`, 1985~), KOSPI (`^KS11`, 1980~) + 임의 미국/한국 티커(`AAPL`, `005930.KS` 등)
- 3계층 데이터 우선순위: 로컬 CSV/Parquet 업로드 > 무료 실제 1시간봉(Dukascopy 2011~, Yahoo 최근 2년) > 초장기 일봉 OHLC 결정론적 보간
- 트레이딩 터미널 UI: 메인 차트 80% 풀뷰, 미래 숨김, 야간/주말 휴장 스킵, 기본 `1초 = 6장중시간` 60fps 리플레이, 전체 역사 미니맵 클릭 점프

## 실행 방법
```powershell
.\scripts\dev.ps1
```
브라우저에서 `http://localhost:5173`을 엽니다.

## 테스트 실행
```powershell
cd backend; .venv\Scripts\python.exe -m pytest -v
cd frontend; npm test; npm run build
```
