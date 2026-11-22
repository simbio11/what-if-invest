export interface SymbolSearchResult {
  symbol: string;
  name: string;
  market: 'US' | 'KR';
  category: string;
}

export const POPULAR_SYMBOLS: SymbolSearchResult[] = [
  { symbol: '^GSPC', name: 'S&P 500 지수', market: 'US', category: '지수' },
  { symbol: '^IXIC', name: 'NASDAQ 종합 지수', market: 'US', category: '지수' },
  { symbol: '^NDX', name: 'NASDAQ 100 지수', market: 'US', category: '지수' },
  { symbol: '^KS11', name: 'KOSPI 종합 지수', market: 'KR', category: '지수' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF (SPY)', market: 'US', category: 'ETF' },
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF (VOO)', market: 'US', category: 'ETF' },
  { symbol: 'QQQ', name: 'Invesco QQQ 나스닥100 ETF', market: 'US', category: 'ETF' },
  { symbol: 'TQQQ', name: 'ProShares 나스닥100 3배 (TQQQ)', market: 'US', category: '레버리지' },
  { symbol: 'SOXL', name: 'Direxion 반도체 3배 (SOXL)', market: 'US', category: '레버리지' },
  { symbol: 'SCHD', name: 'Schwab 미국 배당 ETF (SCHD)', market: 'US', category: '배당ETF' },
  { symbol: 'TLT', name: 'iShares 미국 20년+ 국채 ETF (TLT)', market: 'US', category: '채권' },
  { symbol: 'SGOV', name: 'iShares 미국 0-3개월 국채 (SGOV)', market: 'US', category: '채권' },
  { symbol: 'GLD', name: 'SPDR 금 현물 ETF (GLD)', market: 'US', category: '원자재' },
  { symbol: 'NVDA', name: '엔비디아 (NVIDIA)', market: 'US', category: '미국주식' },
  { symbol: 'AAPL', name: '애플 (Apple)', market: 'US', category: '미국주식' },
  { symbol: 'MSFT', name: '마이크로소프트 (Microsoft)', market: 'US', category: '미국주식' },
  { symbol: 'TSLA', name: '테슬라 (Tesla)', market: 'US', category: '미국주식' },
  { symbol: 'AMZN', name: '아마존 (Amazon)', market: 'US', category: '미국주식' },
  { symbol: 'GOOGL', name: '구글 알파벳 (Alphabet)', market: 'US', category: '미국주식' },
  { symbol: 'META', name: '메타 플랫폼스 (Meta)', market: 'US', category: '미국주식' },
  { symbol: 'AVGO', name: '브로드컴 (Broadcom)', market: 'US', category: '미국주식' },
  { symbol: 'AMD', name: 'AMD (어드밴스드 마이크로)', market: 'US', category: '미국주식' },
  { symbol: 'PLTR', name: '팔란티어 (Palantir)', market: 'US', category: '미국주식' },
  { symbol: 'NFLX', name: '넷플릭스 (Netflix)', market: 'US', category: '미국주식' },
  { symbol: 'TSM', name: 'TSMC (대만반도체)', market: 'US', category: '미국주식' },
  { symbol: 'BRK-B', name: '버크셔 해서웨이 B', market: 'US', category: '미국주식' },
  { symbol: 'BTC-USD', name: '비트코인 (Bitcoin USD)', market: 'US', category: '암호화폐' },
  { symbol: 'ETH-USD', name: '이더리움 (Ethereum USD)', market: 'US', category: '암호화폐' },
  { symbol: '005930.KS', name: '삼성전자', market: 'KR', category: '한국주식' },
  { symbol: '000660.KS', name: 'SK하이닉스', market: 'KR', category: '한국주식' },
  { symbol: '005380.KS', name: '현대차', market: 'KR', category: '한국주식' },
  { symbol: '000270.KS', name: '기아', market: 'KR', category: '한국주식' },
  { symbol: '373220.KS', name: 'LG에너지솔루션', market: 'KR', category: '한국주식' },
  { symbol: '035420.KS', name: 'NAVER (네이버)', market: 'KR', category: '한국주식' },
  { symbol: '035720.KS', name: '카카오', market: 'KR', category: '한국주식' },
  { symbol: '068270.KS', name: '셀트리온', market: 'KR', category: '한국주식' },
  { symbol: '105560.KS', name: 'KB금융', market: 'KR', category: '한국주식' },
  { symbol: '069500.KS', name: 'KODEX 200 ETF', market: 'KR', category: '한국ETF' },
  { symbol: '360750.KS', name: 'TIGER 미국S&P500 ETF', market: 'KR', category: '한국ETF' },
  { symbol: '133690.KS', name: 'TIGER 미국나스닥100 ETF', market: 'KR', category: '한국ETF' },
];

export async function searchSymbols(query: string, limit = 12): Promise<SymbolSearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q) return POPULAR_SYMBOLS.slice(0, limit);

  const scored: Array<[number, SymbolSearchResult]> = [];
  for (const item of POPULAR_SYMBOLS) {
    const symL = item.symbol.toLowerCase();
    const nameL = item.name.toLowerCase();
    if (symL === q) scored.push([0, item]);
    else if (symL.startsWith(q) || nameL.startsWith(q)) scored.push([1, item]);
    else if (symL.includes(q) || nameL.includes(q) || item.category.toLowerCase().includes(q)) {
      scored.push([2, item]);
    }
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].symbol.localeCompare(b[1].symbol));
  const localResults = scored.map((s) => s[1]);

  if (localResults.length >= 6 || q.length < 2) {
    return localResults.slice(0, limit);
  }

  // Enrich with live Yahoo Finance search for arbitrary global tickers
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query.trim())}&quotesCount=6&newsCount=0`,
      {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      }
    );
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as {
        quotes?: Array<{ symbol?: string; shortname?: string; longname?: string; quoteType?: string }>;
      };
      const seen = new Set(localResults.map((r) => r.symbol));
      for (const quote of json.quotes ?? []) {
        const sym = (quote.symbol ?? '').toUpperCase();
        if (!sym || seen.has(sym)) continue;
        seen.add(sym);
        const isKr = sym.endsWith('.KS') || sym.endsWith('.KQ');
        localResults.push({
          symbol: sym,
          name: quote.shortname || quote.longname || sym,
          market: isKr ? 'KR' : 'US',
          category: quote.quoteType === 'ETF' ? 'ETF' : isKr ? '한국주식' : '해외주식',
        });
      }
    }
  } catch {
    // Ignore live search error and return local dictionary hits
  }

  return localResults.slice(0, limit);
}
