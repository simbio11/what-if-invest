# backend/app/services/symbol_search.py
from app.models import SymbolSearchResult

POPULAR_SYMBOLS: tuple[SymbolSearchResult, ...] = (
    # Major Indices
    SymbolSearchResult(symbol="^GSPC", name="S&P 500 지수", market="US", category="지수"),
    SymbolSearchResult(symbol="^IXIC", name="NASDAQ 종합 지수", market="US", category="지수"),
    SymbolSearchResult(symbol="^NDX", name="NASDAQ 100 지수", market="US", category="지수"),
    SymbolSearchResult(symbol="^KS11", name="KOSPI 종합 지수", market="KR", category="지수"),
    # US ETFs
    SymbolSearchResult(symbol="SPY", name="SPDR S&P 500 ETF (SPY)", market="US", category="ETF"),
    SymbolSearchResult(symbol="VOO", name="Vanguard S&P 500 ETF (VOO)", market="US", category="ETF"),
    SymbolSearchResult(symbol="QQQ", name="Invesco QQQ 나스닥100 ETF", market="US", category="ETF"),
    SymbolSearchResult(symbol="TQQQ", name="ProShares 나스닥100 3배 (TQQQ)", market="US", category="레버리지"),
    SymbolSearchResult(symbol="SOXL", name="Direxion 반도체 3배 (SOXL)", market="US", category="레버리지"),
    SymbolSearchResult(symbol="SCHD", name="Schwab 미국 배당 ETF (SCHD)", market="US", category="배당ETF"),
    SymbolSearchResult(symbol="TLT", name="iShares 미국 20년+ 국채 ETF (TLT)", market="US", category="채권"),
    SymbolSearchResult(symbol="SGOV", name="iShares 미국 0-3개월 국채 (SGOV)", market="US", category="채권"),
    SymbolSearchResult(symbol="GLD", name="SPDR 금 현물 ETF (GLD)", market="US", category="원자재"),
    # US Big Tech & Stocks
    SymbolSearchResult(symbol="NVDA", name="엔비디아 (NVIDIA)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="AAPL", name="애플 (Apple)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="MSFT", name="마이크로소프트 (Microsoft)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="TSLA", name="테슬라 (Tesla)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="AMZN", name="아마존 (Amazon)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="GOOGL", name="구글 알파벳 (Alphabet)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="META", name="메타 플랫폼스 (Meta)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="AVGO", name="브로드컴 (Broadcom)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="AMD", name="AMD (어드밴스드 마이크로)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="PLTR", name="팔란티어 (Palantir)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="NFLX", name="넷플릭스 (Netflix)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="TSM", name="TSMC (대만반도체)", market="US", category="미국주식"),
    SymbolSearchResult(symbol="BRK-B", name="버크셔 해서웨이 B", market="US", category="미국주식"),
    # Crypto
    SymbolSearchResult(symbol="BTC-USD", name="비트코인 (Bitcoin USD)", market="US", category="암호화폐"),
    SymbolSearchResult(symbol="ETH-USD", name="이더리움 (Ethereum USD)", market="US", category="암호화폐"),
    # Korea Stocks & ETFs
    SymbolSearchResult(symbol="005930.KS", name="삼성전자", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="000660.KS", name="SK하이닉스", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="005380.KS", name="현대차", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="000270.KS", name="기아", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="373220.KS", name="LG에너지솔루션", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="035420.KS", name="NAVER (네이버)", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="035720.KS", name="카카오", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="068270.KS", name="셀트리온", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="105560.KS", name="KB금융", market="KR", category="한국주식"),
    SymbolSearchResult(symbol="069500.KS", name="KODEX 200 ETF", market="KR", category="한국ETF"),
    SymbolSearchResult(symbol="360750.KS", name="TIGER 미국S&P500 ETF", market="KR", category="한국ETF"),
    SymbolSearchResult(symbol="133690.KS", name="TIGER 미국나스닥100 ETF", market="KR", category="한국ETF"),
)


def search_popular_symbols(query: str, limit: int = 12) -> list[SymbolSearchResult]:
    q = query.strip().lower()
    if not q:
        return list(POPULAR_SYMBOLS[:limit])
    scored: list[tuple[int, SymbolSearchResult]] = []
    for item in POPULAR_SYMBOLS:
        sym_l = item.symbol.lower()
        name_l = item.name.lower()
        if sym_l == q:
            scored.append((0, item))
        elif sym_l.startswith(q) or name_l.startswith(q):
            scored.append((1, item))
        elif q in sym_l or q in name_l or q in item.category.lower():
            scored.append((2, item))
    scored.sort(key=lambda pair: (pair[0], pair[1].symbol))
    return [item for _, item in scored[:limit]]
