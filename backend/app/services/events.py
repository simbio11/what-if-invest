# backend/app/services/events.py
import json
from pathlib import Path
from app.models import BriefingDetailResponse, MarketEvent

_BRIEFINGS_PATH = Path(__file__).resolve().parents[1] / "data" / "briefings.json"
_BRIEFINGS_CACHE: list[dict] | None = None


def _load_briefings_raw() -> list[dict]:
    global _BRIEFINGS_CACHE
    if _BRIEFINGS_CACHE is not None:
        return _BRIEFINGS_CACHE
    if not _BRIEFINGS_PATH.exists():
        _BRIEFINGS_CACHE = []
        return _BRIEFINGS_CACHE
    try:
        _BRIEFINGS_CACHE = json.loads(_BRIEFINGS_PATH.read_text(encoding="utf-8"))
    except Exception:
        _BRIEFINGS_CACHE = []
    return _BRIEFINGS_CACHE


def get_briefing_detail(briefing_id: str) -> BriefingDetailResponse | None:
    for item in _load_briefings_raw():
        if item.get("id") == briefing_id:
            return BriefingDetailResponse(
                id=item["id"],
                date=item["date"],
                title=item["title"],
                summary=item["summary"],
                impact=item["impact"],
                market=item["market"],
                obsidian_uri=item.get("obsidian_uri"),
                rel_path=item.get("rel_path"),
                excerpt=item.get("excerpt", ""),
            )
    return None


HISTORICAL_EVENTS: tuple[MarketEvent, ...] = (
    MarketEvent(
        date="1929-10-24",
        title="검은 목요일 (Black Thursday)",
        summary="뉴욕증시 대폭락이 시작되며 대공황의 서막이 열렸습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="1929-10-29",
        title="검은 화요일 (Black Tuesday)",
        summary="하루 1,600만 주 이상이 투매되며 월스트리트 사상 최악의 패닉이 발생했습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="1933-03-06",
        title="루스벨트 전국 은행 휴업령 (Bank Holiday)",
        summary="금융 시스템 붕괴를 막기 위해 미국 전역 은행 영업을 긴급 중단하고 뉴딜 개혁을 개시했습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="1941-12-08",
        title="진주만 공습 직후 미국 대일 선전포고",
        summary="미국의 제2차 세계대전 본격 참전으로 전시 경제 체제로 전환되었습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1971-08-15",
        title="닉슨 쇼크 — 달러 금태환 정지",
        summary="브레튼우즈 금본위제가 종료되고 현대 변동환율 시대가 열렸습니다.",
        impact="macro",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1973-10-17",
        title="제1차 오일 쇼크 발발",
        summary="OPEC의 석유 금수 조치로 유가가 폭등하며 글로벌 스태그플레이션이 시작되었습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1979-10-06",
        title="폴 볼커 연준 의장 초긴축 선언",
        summary="두 자릿수 인플레이션을 잡기 위해 기준금리를 20%대까지 끌어올리는 고강도 긴축이 시작되었습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="1985-09-22",
        title="플라자 합의 (Plaza Accord)",
        summary="G5가 달러 약세·엔화 강세에 합의하며 한국 증시의 '3저 호황' 랠리가 촉발되었습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1987-10-19",
        title="블랙 먼데이 (Black Monday)",
        summary="다우지수가 하루 만에 -22.6% 폭락하며 사상 최대 일간 낙폭을 기록했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1989-04-01",
        title="코스피 사상 첫 1,000포인트 돌파",
        summary="3저 호황과 올림픽 특수에 힘입어 한국 증시가 1,000선 시대를 열었습니다.",
        impact="bull",
        market="KR",
    ),
    MarketEvent(
        date="1990-08-02",
        title="이라크 쿠웨이트 침공 (걸프전 발발)",
        summary="중동 지정학 위기와 유가 급등으로 글로벌 증시가 동반 급락했습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="1997-07-02",
        title="태국 바트화 변동환율 전환 — 아시아 외환위기 시작",
        summary="동남아 통화 위기가 연쇄 확산되며 아시아 신흥국 증시에 충격을 주었습니다.",
        impact="crisis",
        market="KR",
    ),
    MarketEvent(
        date="1997-11-21",
        title="대한민국 IMF 구제금융 공식 신청",
        summary="외환보유고 고갈 위기로 한국 정부가 IMF에 긴급 구제금융을 요청했습니다.",
        impact="crash",
        market="KR",
    ),
    MarketEvent(
        date="1998-06-16",
        title="코스피 IMF 외환위기 바닥 (280선)",
        summary="극심한 구조조정과 공포 끝에 코스피가 280선에서 역사적 저점을 형성했습니다.",
        impact="crash",
        market="KR",
    ),
    MarketEvent(
        date="1998-09-23",
        title="롱텀캐피털매니지먼트(LTCM) 긴급 구제",
        summary="러시아 디폴트 여파로 대형 헤지펀드 LTCM이 파산 위기에 몰려 월가 공동 구제가 단행되었습니다.",
        impact="crisis",
        market="US",
    ),
    MarketEvent(
        date="1999-12-31",
        title="Y2K 우려 해소 · 닷컴 버블 광풍 절정",
        summary="인터넷·기술주 투기 열풍으로 나스닥이 연간 +85% 이상 폭등했습니다.",
        impact="bull",
        market="US",
    ),
    MarketEvent(
        date="2000-03-10",
        title="닷컴 버블 정점 (나스닥 5,048)",
        summary="나스닥 종합지수가 역사적 고점을 찍은 직후 2년 반에 걸친 기술주 대폭락이 시작되었습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="2001-08-23",
        title="대한민국 IMF 차입금 조기 전액 상환",
        summary="예정보다 3년 앞당겨 IMF 관리체제를 공식 졸업했습니다.",
        impact="bull",
        market="KR",
    ),
    MarketEvent(
        date="2001-09-17",
        title="9·11 테러 이후 뉴욕증시 재개장 급락",
        summary="4거래일 휴장 후 재개장한 미국 증시가 항공·금융주 중심으로 급락했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2002-10-09",
        title="닷컴 버블 붕괴 최종 바닥",
        summary="고점 대비 -78% 폭락했던 나스닥과 S&P 500이 긴 약세장의 바닥을 다졌습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="2007-07-25",
        title="코스피 사상 첫 2,000포인트 돌파",
        summary="조선·철강·중국 성장 수혜로 한국 증시가 2,000선 시대에 진입했습니다.",
        impact="bull",
        market="KR",
    ),
    MarketEvent(
        date="2008-03-16",
        title="베어스턴스 파산 위기 — JP모건 헐값 인수",
        summary="서브프라임 모기지 부실로 월가 5위 투자은행이 무너지며 시스템 위기가 가시화되었습니다.",
        impact="crisis",
        market="US",
    ),
    MarketEvent(
        date="2008-09-15",
        title="리먼 브라더스 파산 보호 신청",
        summary="미국 4위 투자은행 리먼 브라더스가 파산하며 글로벌 금융위기가 폭발했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2008-10-03",
        title="미국 7,000억 달러 부실자산 구제법(TARP) 서명",
        summary="금융 시스템 마비를 막기 위한 대규모 공적자금 투입이 확정되었습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="2008-10-24",
        title="코스피 글로벌 금융위기 패닉 바닥 (892선)",
        summary="원/달러 환율 1,500원 육박과 외국인 투매로 코스피가 장중 900선 아래로 추락했습니다.",
        impact="crash",
        market="KR",
    ),
    MarketEvent(
        date="2008-11-25",
        title="연준(Fed) 1차 양적완화(QE1) 전격 개시",
        summary="사상 첫 대규모 자산 매입 프로그램 발표로 유동성 공급 시대가 열렸습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2009-03-09",
        title="글로벌 금융위기 증시 대바닥 (S&P 500 666)",
        summary="최악의 비관론 속에서 11년 장기 강세장의 출발점이 된 역사적 저점이 형성되었습니다.",
        impact="bull",
        market="US",
    ),
    MarketEvent(
        date="2010-05-06",
        title="플래시 크래시 (Flash Crash)",
        summary="알고리즘 매매 폭주로 다우지수가 수 분 만에 약 1,000포인트 급락 후 급반등했습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="2011-08-05",
        title="S&P, 미국 국가신용등급 사상 첫 강등 (AAA → AA+)",
        summary="미국의 재정적자·부채한도 갈등 여파로 글로벌 증시가 단기 급락했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2012-07-26",
        title="드라기 ECB 총재 'Whatever it takes' 연설",
        summary="유로존 붕괴 공포를 잠재우며 유럽 재정위기 해결의 결정적 전환점이 되었습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2013-05-22",
        title="버냉키 테이퍼 탠트럼 (양적완화 축소 시사)",
        summary="연준의 자산매입 축소 언급으로 국채 금리가 급등하고 신흥국 증시가 흔들렸습니다.",
        impact="macro",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2015-08-24",
        title="중국 위안화 평가절하 쇼크",
        summary="중국 경기 둔화 우려와 위안화 절하로 글로벌 증시에 급락 파동이 발생했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2016-06-24",
        title="영국 브렉시트(Brexit) 국민투표 가결",
        summary="예상을 깬 영국의 EU 탈퇴 결정으로 파운드화와 글로벌 증시가 급락했습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2016-11-09",
        title="도널드 트럼프 미국 대통령 당선 — 감세 랠리",
        summary="법인세 인하 및 인프라 투자 기대감으로 미국 증시가 강한 상승 추세에 진입했습니다.",
        impact="bull",
        market="US",
    ),
    MarketEvent(
        date="2018-02-05",
        title="볼마겟돈 (Volmageddon · VIX 폭등)",
        summary="저변동성 파생상품 청산 연쇄 반응으로 S&P 500이 하루 -4.1% 급락했습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="2018-12-24",
        title="크리스마스 이브 급락 & 파월 피벗 직전 바닥",
        summary="연준 긴축과 미·중 무역전쟁 공포로 약세장 직전까지 하락한 뒤 급반등이 시작되었습니다.",
        impact="crash",
        market="US",
    ),
    MarketEvent(
        date="2020-02-24",
        title="코로나19 글로벌 팬데믹 확산 본격화",
        summary="이탈리아·한국 등 전 세계 확진자 급증으로 글로벌 증시 급락장이 개시되었습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2020-03-09",
        title="코로나 패닉 — 뉴욕증시 1차 서킷브레이커 발동",
        summary="팬데믹 공포와 산유국 유가 전쟁이 겹치며 S&P 500이 -7.6% 폭락했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2020-03-19",
        title="코스피 코로나 패닉 바닥 (1,439선) · 한미 통화스와프 체결",
        summary="600억 달러 한미 통화스와프 발표와 동학개미 매수세 유입으로 V자 반등이 시작되었습니다.",
        impact="bull",
        market="KR",
    ),
    MarketEvent(
        date="2020-03-23",
        title="연준 사상 초유 무제한 양적완화(QE) 선언",
        summary="무제한 국채·회사채 매입 발표와 함께 미국 증시가 역사적 대반등을 시작했습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2020-11-09",
        title="화이자 코로나19 백신 90% 예방효과 발표",
        summary="경제 정상화 기대감으로 글로벌 증시와 경기민감주가 동반 급등했습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2021-01-28",
        title="게임스톱(GME) 밈스톡 숏스퀴즈 광풍",
        summary="개인투자자 유동성 장세가 정점에 달하며 투기적 변동성이 극대화되었습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="2021-06-25",
        title="코스피 사상 첫 3,300포인트 돌파",
        summary="풍부한 유동성과 반도체·배터리 강세로 코스피가 종가 기준 3,302선을 기록했습니다.",
        impact="bull",
        market="KR",
    ),
    MarketEvent(
        date="2022-02-24",
        title="러시아 우크라이나 전면 침공",
        summary="에너지·곡물 가격 급등과 글로벌 인플레이션 심화로 증시 변동성이 확대되었습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2022-03-16",
        title="연준 제로금리 종료 — 공격적 금리 인상 사이클 개시",
        summary="40년 만의 고인플레이션 대응을 위해 초고속 긴축이 시작되며 성장주가 급락했습니다.",
        impact="macro",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2022-06-15",
        title="연준 자이언트 스텝 (+75bp 금리 인상)",
        summary="1994년 이후 첫 0.75%p 대폭 인상으로 주식·채권 동반 약세장이 심화되었습니다.",
        impact="macro",
        market="US",
    ),
    MarketEvent(
        date="2023-03-10",
        title="실리콘밸리은행(SVB) 파산 — 미국 지역은행 위기",
        summary="고금리 직격탄으로 SVB가 파산했으나 연준의 긴급 유동성(BTFP)으로 확산을 차단했습니다.",
        impact="crisis",
        market="US",
    ),
    MarketEvent(
        date="2023-05-25",
        title="엔비디아 AI 어닝 서프라이즈 — 생성형 AI 랠리 폭발",
        summary="데이터센터 GPU 매출 폭증 가이던스로 글로벌 AI 반도체 대세 상승장이 본격화되었습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2024-08-05",
        title="엔캐리 트레이드 청산 쇼크 — 한·일 증시 서킷브레이커",
        summary="일본 금리 인상과 미국 침체 우려가 겹치며 코스피 -8.77%, 닛케이 -12.4% 폭락했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2024-09-18",
        title="연준 4년 반 만의 피벗 — 빅컷(-50bp) 금리 인하",
        summary="긴축 사이클이 공식 종료되며 완화적 통화정책 전환이 확인되었습니다.",
        impact="bull",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2025-01-27",
        title="딥시크(DeepSeek) 저비용 AI 모델 쇼크",
        summary="고효율 오픈소스 AI 충격으로 미국 반도체·빅테크 주가가 하루 만에 급락했습니다.",
        impact="crash",
        market="GLOBAL",
    ),
    MarketEvent(
        date="2025-04-02",
        title="미국 전면적 상호관세 발표 충격",
        summary="글로벌 무역전쟁 재점화 우려로 뉴욕·아시아 증시가 급락하며 변동성이 치솟았습니다.",
        impact="crisis",
        market="GLOBAL",
    ),
)


def get_market_events(
    start: str | None = None,
    end: str | None = None,
    market: str | None = None,
) -> list[MarketEvent]:
    """Return curated historical events + local stock briefings filtered by optional date range and market."""
    allowed_markets: set[str] | None = None
    if market:
        m = market.strip().upper()
        if m in ("US", "KR"):
            allowed_markets = {m, "GLOBAL"}
        elif m == "GLOBAL":
            allowed_markets = {"GLOBAL"}

    combined: list[MarketEvent] = list(HISTORICAL_EVENTS)
    for item in _load_briefings_raw():
        combined.append(
            MarketEvent(
                id=item.get("id"),
                date=item["date"],
                title=item["title"],
                summary=item["summary"],
                impact=item["impact"],
                market=item["market"],
                source_type="briefing",
                obsidian_uri=item.get("obsidian_uri"),
                rel_path=item.get("rel_path"),
            )
        )

    out: list[MarketEvent] = []
    for ev in combined:
        if start and ev.date < start:
            continue
        if end and ev.date > end:
            continue
        if allowed_markets is not None and ev.market not in allowed_markets:
            continue
        out.append(ev)
    out.sort(key=lambda e: (e.date, 0 if e.source_type == "briefing" else 1))
    return out
