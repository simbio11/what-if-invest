# backend/app/services/resolver.py
from datetime import date, datetime, timedelta, timezone as dt_timezone
import pandas as pd

from app.models import (
    CoverageSegment,
    DailyBar,
    DataSourceTag,
    OverviewResponse,
    ReplayBar,
    ReplayBarsResponse,
    SymbolInfo,
)
from app.providers.base import normalize_ohlcv_df
from app.providers.dukascopy import DukascopyProvider
from app.providers.local_file import LocalFileProvider
from app.providers.presets import PresetSpec, get_symbol_spec, list_presets
from app.providers.stooq import StooqProvider
from app.providers.yahoo import YahooProvider
from app.services.interpolator import interpolate_daily_df
from app.storage.cache import ParquetCacheStore


class SymbolNotFoundError(Exception):
    pass


class InvalidDateRangeError(Exception):
    pass


def _group_by_date(df: pd.DataFrame | None, dates_set: set[str]) -> dict[str, pd.DataFrame]:
    """Slice an hourly DataFrame to the requested dates and bucket rows sorted by timestamp."""
    by_date: dict[str, pd.DataFrame] = {}
    if df is None or df.empty:
        return by_date
    sub = df[df["date"].isin(dates_set)]
    for d_str, grp in sub.groupby("date"):
        by_date[str(d_str)] = grp.sort_values("time")
    return by_date


def _split_coverage_range(
    min_d: str,
    max_d: str,
    cutoff: str,
    real_source: DataSourceTag,
) -> list[CoverageSegment]:
    """Partition [min_d, max_d] into interpolated and real-hourly coverage around cutoff."""
    if max_d < cutoff:
        return [CoverageSegment(from_date=min_d, to_date=max_d, source="interpolated")]
    if min_d >= cutoff:
        return [CoverageSegment(from_date=min_d, to_date=max_d, source=real_source)]
    return [
        CoverageSegment(from_date=min_d, to_date=cutoff, source="interpolated"),
        CoverageSegment(from_date=cutoff, to_date=max_d, source=real_source),
    ]


class MarketDataResolver:
    """Resolves daily/hourly market data across local overrides, CFD/recent hourly feeds, and daily interpolation."""

    def __init__(
        self,
        cache: ParquetCacheStore,
        local_provider: LocalFileProvider,
        yahoo_provider: YahooProvider,
        stooq_provider: StooqProvider,
        dukascopy_provider: DukascopyProvider,
    ) -> None:
        self.cache = cache
        self.local = local_provider
        self.yahoo = yahoo_provider
        self.stooq = stooq_provider
        self.dukascopy = dukascopy_provider

    def list_symbols(self) -> list[SymbolInfo]:
        seen: set[str] = set()
        result: list[SymbolInfo] = []

        for spec in list_presets():
            seen.add(spec.symbol)
            cached = self.cache.read_daily(spec.symbol)
            min_d = str(cached["date"].iloc[0]) if cached is not None and not cached.empty else spec.known_min_date
            max_d = str(cached["date"].iloc[-1]) if cached is not None and not cached.empty else None
            result.append(
                SymbolInfo(
                    symbol=spec.symbol,
                    name=spec.name,
                    market=spec.market,
                    timezone=spec.timezone,
                    is_preset=True,
                    has_local_data=self.local.has_local_data(spec.symbol),
                    min_date=min_d,
                    max_date=max_d,
                )
            )

        for sym in self.local.list_local_symbols():
            if sym in seen:
                continue
            spec = get_symbol_spec(sym)
            local_d = self.local.load_daily(sym)
            local_h = self.local.load_hourly(sym)
            ref = local_d if local_d is not None and not local_d.empty else local_h
            min_d = str(ref["date"].iloc[0]) if ref is not None and not ref.empty else None
            max_d = str(ref["date"].iloc[-1]) if ref is not None and not ref.empty else None
            result.append(
                SymbolInfo(
                    symbol=spec.symbol,
                    name=spec.name,
                    market=spec.market,
                    timezone=spec.timezone,
                    is_preset=False,
                    has_local_data=True,
                    min_date=min_d,
                    max_date=max_d,
                )
            )
        return result

    def _get_daily_df(self, spec: PresetSpec) -> tuple[pd.DataFrame, str | None]:
        notice: str | None = None
        cached = self.cache.read_daily(spec.symbol)
        today_str = date.today().isoformat()
        stale_cutoff = (date.today() - timedelta(days=2)).isoformat()

        if cached is not None and not cached.empty:
            last_cached = str(cached["date"].iloc[-1])
            if last_cached < stale_cutoff:
                delta = self.yahoo.fetch_daily(spec.yahoo_symbol, start_date=last_cached)
                if not delta.empty:
                    cached = normalize_ohlcv_df(pd.concat([cached, delta], ignore_index=True), time_col="date")
                    self.cache.write_daily(spec.symbol, cached)
            daily_df = cached
        else:
            frames: list[pd.DataFrame] = []
            if spec.stooq_symbol:
                stooq_df = self.stooq.fetch_daily(spec.stooq_symbol)
                if not stooq_df.empty:
                    frames.append(stooq_df)
                else:
                    notice = "Stooq 초장기 데이터에 일시적으로 연결할 수 없어 Yahoo Finance 구간으로 표시합니다."
            yahoo_df = self.yahoo.fetch_daily(spec.yahoo_symbol)
            if not yahoo_df.empty:
                frames.append(yahoo_df)
            if frames:
                daily_df = normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="date")
                self.cache.write_daily(spec.symbol, daily_df)
            else:
                daily_df = pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

        # Priority 1: Local daily overrides cached/remote daily dates
        local_daily = self.local.load_daily(spec.symbol)
        if local_daily is not None and not local_daily.empty:
            if daily_df.empty:
                daily_df = normalize_ohlcv_df(local_daily, time_col="date")
            else:
                daily_df = normalize_ohlcv_df(
                    pd.concat([daily_df, local_daily], ignore_index=True), time_col="date"
                )

        # Fallback: derive daily from local hourly if no daily source exists
        if daily_df.empty:
            local_h = self.local.load_hourly(spec.symbol)
            if local_h is not None and not local_h.empty:
                agg = (
                    local_h.groupby("date", as_index=False)
                    .agg(
                        open=("open", "first"),
                        high=("high", "max"),
                        low=("low", "min"),
                        close=("close", "last"),
                        volume=("volume", "sum"),
                    )
                )
                daily_df = normalize_ohlcv_df(agg, time_col="date")

        daily_df = daily_df[daily_df["date"] <= today_str].reset_index(drop=True)
        if daily_df.empty:
            raise SymbolNotFoundError(f"심볼 '{spec.symbol}'의 시장 데이터를 찾을 수 없습니다.")

        return daily_df, notice

    def _build_coverage(self, spec: PresetSpec, daily_df: pd.DataFrame) -> list[CoverageSegment]:
        min_d = str(daily_df["date"].iloc[0])
        max_d = str(daily_df["date"].iloc[-1])

        if spec.dukascopy_instrument and spec.dukascopy_start_year:
            cutoff = f"{spec.dukascopy_start_year}-09-19"
            real_source: DataSourceTag = "dukascopy"
        else:
            cutoff = (date.today() - timedelta(days=720)).isoformat()
            real_source = "yahoo_1h"

        segments = _split_coverage_range(min_d, max_d, cutoff, real_source)

        local_daily = self.local.load_daily(spec.symbol)
        if local_daily is not None and not local_daily.empty:
            segments.append(
                CoverageSegment(
                    from_date=str(local_daily["date"].iloc[0]),
                    to_date=str(local_daily["date"].iloc[-1]),
                    source="local_interpolated",
                )
            )

        local_h = self.local.load_hourly(spec.symbol)
        if local_h is not None and not local_h.empty:
            segments.append(
                CoverageSegment(
                    from_date=str(local_h["date"].iloc[0]),
                    to_date=str(local_h["date"].iloc[-1]),
                    source="local",
                )
            )
        return segments

    def get_daily_dataframe(self, symbol: str) -> tuple[PresetSpec, pd.DataFrame, str | None]:
        """Return resolved symbol metadata, full sorted daily OHLCV DataFrame, and optional notice."""
        spec = get_symbol_spec(symbol)
        daily_df, notice = self._get_daily_df(spec)
        return spec, daily_df, notice

    def get_overview(self, symbol: str) -> OverviewResponse:
        spec = get_symbol_spec(symbol)
        daily_df, notice = self._get_daily_df(spec)
        bars = [
            DailyBar(
                time=str(r.date),
                open=float(r.open),
                high=float(r.high),
                low=float(r.low),
                close=float(r.close),
                volume=float(r.volume),
            )
            for r in daily_df.itertuples(index=False)
        ]
        return OverviewResponse(
            symbol=spec.symbol,
            name=spec.name,
            market=spec.market,
            timezone=spec.timezone,
            min_date=bars[0].time,
            max_date=bars[-1].time,
            bars=bars,
            coverage=self._build_coverage(spec, daily_df),
            notice=notice,
        )

    def _get_dukascopy_for_years(self, spec: PresetSpec, years: set[int]) -> pd.DataFrame:
        if not spec.dukascopy_instrument or not spec.dukascopy_start_year:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        now_year = datetime.now(dt_timezone.utc).year
        frames: list[pd.DataFrame] = []
        for year in sorted(years):
            if year < spec.dukascopy_start_year:
                continue
            cached = self.cache.read_hourly_year("dukascopy", spec.symbol, year)
            cache_path = self.cache.hourly_year_path("dukascopy", spec.symbol, year)
            is_fresh = False
            if cached is not None:
                if year < now_year:
                    is_fresh = True
                else:
                    age_sec = datetime.now().timestamp() - cache_path.stat().st_mtime
                    is_fresh = age_sec < 24 * 3600
            if is_fresh and cached is not None:
                if not cached.empty:
                    frames.append(cached)
                continue
            fetched = self.dukascopy.fetch_hourly_year(
                spec.dukascopy_instrument,
                year=year,
                point_scale=spec.dukascopy_point_scale,
                timezone=spec.timezone,
            )
            if not fetched.empty:
                self.cache.write_hourly_year("dukascopy", spec.symbol, year, fetched)
                frames.append(fetched)
        if not frames:
            return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])
        return normalize_ohlcv_df(pd.concat(frames, ignore_index=True), time_col="time")

    def _get_yahoo_1h_cached(self, spec: PresetSpec) -> pd.DataFrame:
        now_year = datetime.now(dt_timezone.utc).year
        cache_path = self.cache.hourly_year_path("yahoo_1h", spec.symbol, now_year)
        cached = self.cache.read_hourly_year("yahoo_1h", spec.symbol, now_year)
        if cached is not None and cache_path.exists():
            age_sec = datetime.now().timestamp() - cache_path.stat().st_mtime
            if age_sec < 24 * 3600:
                return cached
        fetched = self.yahoo.fetch_hourly_recent(spec.yahoo_symbol, spec.timezone)
        if not fetched.empty:
            self.cache.write_hourly_year("yahoo_1h", spec.symbol, now_year, fetched)
        return fetched

    @staticmethod
    def _scale_dukascopy_to_spot(duka_day: pd.DataFrame, spot_close: float) -> pd.DataFrame:
        out = duka_day.copy()
        last_close = float(out["close"].iloc[-1])
        if last_close > 0 and spot_close > 0:
            factor = spot_close / last_close
            for col in ("open", "high", "low", "close"):
                out[col] = out[col] * factor
        return out

    def get_replay_bars(
        self,
        symbol: str,
        start: str,
        end: str | None = None,
        context_days: int = 60,
        cursor: str | None = None,
        limit_bars: int = 1500,
    ) -> ReplayBarsResponse:
        if end is not None and start > end:
            raise InvalidDateRangeError("시작일은 종료일보다 이후일 수 없습니다.")

        spec = get_symbol_spec(symbol)
        daily_df, _ = self._get_daily_df(spec)
        all_dates = list(daily_df["date"])
        max_avail = all_dates[-1]
        effective_end = min(end, max_avail) if end else max_avail

        if start > max_avail:
            raise InvalidDateRangeError(f"시작일({start})이 가용 최신일({max_avail}) 이후입니다.")

        # Determine trading days in [chunk_start_idx .. end_idx]
        start_idx = int(daily_df["date"].searchsorted(start, side="left"))
        if start_idx >= len(daily_df):
            raise InvalidDateRangeError(f"시작일({start}) 이후 거래 데이터가 없습니다.")
        actual_start_date = all_dates[start_idx]

        end_idx = int(daily_df["date"].searchsorted(effective_end, side="right")) - 1
        if end_idx < start_idx:
            raise InvalidDateRangeError("지정한 구간에 거래일이 없습니다.")

        if cursor is None:
            fetch_start_idx = max(0, start_idx - max(0, context_days))
        else:
            fetch_start_idx = int(daily_df["date"].searchsorted(cursor, side="left"))
            if fetch_start_idx > end_idx:
                return ReplayBarsResponse(
                    symbol=spec.symbol,
                    timezone=spec.timezone,
                    replay_start_time=None,
                    bars=[],
                    next_cursor=None,
                    has_more=False,
                )

        # Trading-day aligned chunk slice (~6 bars/day target)
        target_days = max(1, (limit_bars + 5) // 6)
        chunk_end_idx = min(end_idx, fetch_start_idx + target_days - 1)
        has_more = chunk_end_idx < end_idx
        next_cursor = all_dates[chunk_end_idx + 1] if has_more else None

        chunk_daily = daily_df.iloc[fetch_start_idx : chunk_end_idx + 1].reset_index(drop=True)
        chunk_dates_set = set(chunk_daily["date"])
        chunk_years = {int(d[:4]) for d in chunk_dates_set}

        # Load Priority 1 (local) and Priority 2 (dukascopy / yahoo_1h) only for needed dates
        local_hourly = self.local.load_hourly(spec.symbol)
        local_daily = self.local.load_daily(spec.symbol)
        local_daily_dates = set(local_daily["date"]) if local_daily is not None and not local_daily.empty else set()

        local_h_by_date = _group_by_date(local_hourly, chunk_dates_set)
        duka_by_date = _group_by_date(self._get_dukascopy_for_years(spec, chunk_years), chunk_dates_set)

        yahoo_cutoff = (date.today() - timedelta(days=730)).isoformat()
        yahoo_by_date: dict[str, pd.DataFrame] = {}
        if any(d >= yahoo_cutoff and d not in local_h_by_date and d not in duka_by_date for d in chunk_dates_set):
            yahoo_by_date = _group_by_date(self._get_yahoo_1h_cached(spec), chunk_dates_set)

        bars: list[ReplayBar] = []
        replay_start_time: int | None = None
        last_time: int | None = None

        for row in chunk_daily.itertuples(index=False):
            d_str = str(row.date)
            is_ctx = cursor is None and d_str < actual_start_date
            day_source: DataSourceTag
            if d_str in local_h_by_date:
                day_df = local_h_by_date[d_str]
                day_source = "local"
            elif d_str in duka_by_date:
                day_df = self._scale_dukascopy_to_spot(duka_by_date[d_str], float(row.close))
                day_source = "dukascopy"
            elif d_str in yahoo_by_date:
                day_df = yahoo_by_date[d_str]
                day_source = "yahoo_1h"
            else:
                tag: DataSourceTag = "local_interpolated" if d_str in local_daily_dates else "interpolated"
                single = pd.DataFrame(
                    [
                        {
                            "date": d_str,
                            "open": row.open,
                            "high": row.high,
                            "low": row.low,
                            "close": row.close,
                            "volume": row.volume,
                        }
                    ]
                )
                day_df = interpolate_daily_df(spec.symbol, single, spec.timezone, source_tag=tag)
                day_source = tag

            for b in day_df.itertuples(index=False):
                t = int(b.time)
                if last_time is not None and t <= last_time:
                    continue
                last_time = t
                if not is_ctx and replay_start_time is None:
                    replay_start_time = t
                bars.append(
                    ReplayBar(
                        time=t,
                        open=round(float(b.open), 4),
                        high=round(float(b.high), 4),
                        low=round(float(b.low), 4),
                        close=round(float(b.close), 4),
                        volume=round(float(b.volume), 2),
                        source=day_source,
                        is_context=is_ctx,
                    )
                )

        return ReplayBarsResponse(
            symbol=spec.symbol,
            timezone=spec.timezone,
            replay_start_time=replay_start_time,
            bars=bars,
            next_cursor=next_cursor,
            has_more=has_more,
        )
