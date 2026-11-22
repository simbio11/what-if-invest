from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class PresetSpec:
    symbol: str
    name: str
    market: Literal["US", "KR"]
    timezone: str
    is_preset: bool
    yahoo_symbol: str
    stooq_symbol: str | None = None
    dukascopy_instrument: str | None = None
    dukascopy_point_scale: float = 1000.0
    dukascopy_start_year: int | None = None
    known_min_date: str | None = None


_PRESETS: dict[str, PresetSpec] = {
    "^GSPC": PresetSpec(
        symbol="^GSPC",
        name="S&P 500",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^GSPC",
        dukascopy_instrument="USA500IDXUSD",
        dukascopy_point_scale=1000.0,
        dukascopy_start_year=2011,
        known_min_date="1927-12-30",
    ),
    "^IXIC": PresetSpec(
        symbol="^IXIC",
        name="NASDAQ 종합",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^IXIC",
        known_min_date="1971-02-05",
    ),
    "^NDX": PresetSpec(
        symbol="^NDX",
        name="NASDAQ 100",
        market="US",
        timezone="America/New_York",
        is_preset=True,
        yahoo_symbol="^NDX",
        dukascopy_instrument="USATECHIDXUSD",
        dukascopy_point_scale=1000.0,
        dukascopy_start_year=2011,
        known_min_date="1985-10-01",
    ),
    "^KS11": PresetSpec(
        symbol="^KS11",
        name="KOSPI",
        market="KR",
        timezone="Asia/Seoul",
        is_preset=True,
        yahoo_symbol="^KS11",
        stooq_symbol="^kospi",
        known_min_date="1980-01-04",
    ),
}


def list_presets() -> list[PresetSpec]:
    return list(_PRESETS.values())


def get_symbol_spec(symbol: str) -> PresetSpec:
    cleaned = symbol.strip().upper()
    if cleaned in _PRESETS:
        return _PRESETS[cleaned]
    is_kr = cleaned.endswith(".KS") or cleaned.endswith(".KQ") or cleaned == "KS11"
    if cleaned == "KS11":
        return _PRESETS["^KS11"]
    return PresetSpec(
        symbol=cleaned,
        name=cleaned,
        market="KR" if is_kr else "US",
        timezone="Asia/Seoul" if is_kr else "America/New_York",
        is_preset=False,
        yahoo_symbol=cleaned,
    )
