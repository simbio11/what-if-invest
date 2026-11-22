export type MarketCode = 'US' | 'KR';

export interface PresetSpec {
  symbol: string;
  name: string;
  market: MarketCode;
  timezone: string;
  is_preset: boolean;
  yahoo_symbol: string;
  stooq_symbol?: string;
  known_min_date?: string;
  seed_slug?: string;
}

const PRESETS: Record<string, PresetSpec> = {
  '^GSPC': {
    symbol: '^GSPC',
    name: 'S&P 500',
    market: 'US',
    timezone: 'America/New_York',
    is_preset: true,
    yahoo_symbol: '^GSPC',
    known_min_date: '1927-12-30',
    seed_slug: '_GSPC',
  },
  '^IXIC': {
    symbol: '^IXIC',
    name: 'NASDAQ 종합',
    market: 'US',
    timezone: 'America/New_York',
    is_preset: true,
    yahoo_symbol: '^IXIC',
    known_min_date: '1971-02-05',
    seed_slug: '_IXIC',
  },
  '^NDX': {
    symbol: '^NDX',
    name: 'NASDAQ 100',
    market: 'US',
    timezone: 'America/New_York',
    is_preset: true,
    yahoo_symbol: '^NDX',
    known_min_date: '1985-10-01',
    seed_slug: '_NDX',
  },
  '^KS11': {
    symbol: '^KS11',
    name: 'KOSPI',
    market: 'KR',
    timezone: 'Asia/Seoul',
    is_preset: true,
    yahoo_symbol: '^KS11',
    stooq_symbol: '^kospi',
    known_min_date: '1996-12-11',
    seed_slug: '_KS11',
  },
};

export const KNOWN_SEED_SLUGS = new Set([
  '_GSPC',
  '_IXIC',
  '_NDX',
  '_KS11',
  'AAPL',
  '005930_KS',
]);

export function safeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '_');
}

export function listPresets(): PresetSpec[] {
  return Object.values(PRESETS);
}

export function getSymbolSpec(symbol: string): PresetSpec {
  const cleaned = symbol.trim().toUpperCase();
  if (cleaned in PRESETS) {
    return PRESETS[cleaned];
  }
  if (cleaned === 'KS11') {
    return PRESETS['^KS11'];
  }
  const isKr = cleaned.endsWith('.KS') || cleaned.endsWith('.KQ');
  const slug = safeSymbol(cleaned);
  return {
    symbol: cleaned,
    name: cleaned,
    market: isKr ? 'KR' : 'US',
    timezone: isKr ? 'Asia/Seoul' : 'America/New_York',
    is_preset: false,
    yahoo_symbol: cleaned,
    seed_slug: KNOWN_SEED_SLUGS.has(slug) ? slug : undefined,
  };
}
