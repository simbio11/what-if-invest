from datetime import date, timedelta
from pathlib import Path
import pandas as pd
import pytest

from app.models import AllocationItem, DipTier, SimulateRequest, StrategyParams
from app.providers.local_file import LocalFileProvider
from app.services.resolver import InvalidDateRangeError, MarketDataResolver, SymbolNotFoundError
from app.services.simulator import (
    InvalidAllocationError,
    InvalidSimulationParamsError,
    PortfolioSimulator,
)
from app.storage.cache import ParquetCacheStore


def _make_business_dates(start: str, count: int) -> list[str]:
    d = date.fromisoformat(start)
    out: list[str] = []
    while len(out) < count:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


class SyntheticYahoo:
    def __init__(self, series_map: dict[str, pd.DataFrame]) -> None:
        self.series_map = series_map

    def fetch_daily(self, sym: str, start_date=None) -> pd.DataFrame:
        if sym in self.series_map:
            return self.series_map[sym].copy()
        return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

    def fetch_hourly_recent(self, sym: str, timezone: str) -> pd.DataFrame:
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


class EmptyProvider:
    def fetch_daily(self, *args, **kwargs):
        return pd.DataFrame(columns=["date", "open", "high", "low", "close", "volume"])

    def fetch_hourly_year(self, *args, **kwargs):
        return pd.DataFrame(columns=["time", "date", "open", "high", "low", "close", "volume"])


def _df_from_closes(dates: list[str], closes: list[float]) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "date": dates,
            "open": closes,
            "high": [c * 1.01 for c in closes],
            "low": [c * 0.99 for c in closes],
            "close": closes,
            "volume": [1000.0] * len(closes),
        }
    )


def _build_simulator(tmp_path: Path, series_map: dict[str, pd.DataFrame]) -> PortfolioSimulator:
    local = LocalFileProvider(tmp_path / "local")
    resolver = MarketDataResolver(
        cache=ParquetCacheStore(tmp_path / "cache"),
        local_provider=local,
        yahoo_provider=SyntheticYahoo(series_map),
        stooq_provider=EmptyProvider(),
        dukascopy_provider=EmptyProvider(),
    )
    return PortfolioSimulator(resolver)


def test_equal_planned_capital_and_accounting_identity_across_four_strategies(tmp_path: Path):
    dates = _make_business_dates("2020-01-02", 90)
    # V-shaped crash then recovery so dip_buy and ma_weighted both trigger
    closes = []
    for i in range(90):
        if i < 20:
            closes.append(100.0 + i * 0.5)
        elif i < 45:
            closes.append(110.0 - (i - 19) * 1.8)
        else:
            closes.append(65.0 + (i - 44) * 1.6)

    sim = _build_simulator(tmp_path, {"^GSPC": _df_from_closes(dates, closes)})
    req = SimulateRequest(
        allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
        start_date=dates[0],
        end_date=dates[-1],
        currency="KRW",
        initial_capital=1_000_000,
        recurring_amount=500_000,
        frequency="monthly",
        strategy="dip_buy",
        strategy_params=StrategyParams(ma_window=10),
    )
    res = sim.simulate(req)

    # All 4 strategies must be returned, ranked 1..4, and receive identical total_deposited
    assert len(res.comparisons) == 4
    assert [c.rank for c in res.comparisons] == [1, 2, 3, 4]
    deposited_values = {c.summary.total_deposited for c in res.comparisons}
    assert len(deposited_values) == 1

    # Daily accounting identity: equity == sum(holdings.value) + cash
    for pt in res.selected.timeline:
        holdings_sum = sum(h.value for h in pt.holdings)
        assert pt.equity == pytest.approx(holdings_sum + pt.cash, abs=0.05)
        assert pt.cash >= -1e-6
        assert pt.drawdown_pct <= 0.0

    # Dip buy must have executed trades during the crash
    assert len(res.selected.trades) > 0
    assert any(t.reason.startswith("dip_-") for t in res.selected.trades)


def test_lump_sum_beats_dca_in_monotonic_bull_and_dip_buy_holds_cash(tmp_path: Path):
    dates = _make_business_dates("2020-01-02", 120)
    closes = [100.0 + i * 2.0 for i in range(120)]
    sim = _build_simulator(tmp_path, {"^GSPC": _df_from_closes(dates, closes)})

    res = sim.simulate(
        SimulateRequest(
            allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
            start_date=dates[0],
            end_date=dates[-1],
            currency="USD",
            initial_capital=1000,
            recurring_amount=500,
            frequency="monthly",
            strategy="dip_buy",
        )
    )

    by_strat = {c.summary.strategy: c.summary for c in res.comparisons}
    assert by_strat["lump_sum"].final_equity > by_strat["dca"].final_equity
    # Monotonic rise never triggers dip tiers -> cash waits uninvested
    assert by_strat["dip_buy"].buy_count == 0
    assert by_strat["dip_buy"].final_cash == pytest.approx(by_strat["dip_buy"].total_deposited, abs=0.01)
    assert res.selected.ending.title == "현금 대기의 역설"


def test_ma_weighted_uses_prior_warmup_and_scales_above_vs_below(tmp_path: Path):
    # 20 warmup days at 100.0, then 10 days above MA (120.0), then 10 days below MA (80.0)
    dates = _make_business_dates("2020-01-02", 40)
    closes = [100.0] * 20 + [120.0] * 10 + [80.0] * 10
    sim = _build_simulator(tmp_path, {"^GSPC": _df_from_closes(dates, closes)})

    res = sim.simulate(
        SimulateRequest(
            allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
            start_date=dates[20],
            end_date=dates[-1],
            currency="USD",
            initial_capital=0,
            recurring_amount=1000,
            frequency="weekly",
            strategy="ma_weighted",
            strategy_params=StrategyParams(ma_window=20, ma_above_mult=0.5, ma_below_mult=2.0),
        )
    )

    above_trades = [t for t in res.selected.trades if t.reason == "ma_above"]
    below_trades = [t for t in res.selected.trades if t.reason == "ma_below"]
    assert len(above_trades) >= 1
    assert len(below_trades) >= 1
    assert above_trades[0].amount == pytest.approx(500.0, abs=0.01)
    assert below_trades[0].amount > 1000.0  # deploys saved dry powder up to 2.0x


def test_dip_buy_respects_cooldown_days(tmp_path: Path):
    dates = _make_business_dates("2020-01-02", 15)
    # Day 0 = 100, days 1..14 stay at 80 (-20% drawdown continuously)
    closes = [100.0] + [80.0] * 14
    sim = _build_simulator(tmp_path, {"^GSPC": _df_from_closes(dates, closes)})

    res = sim.simulate(
        SimulateRequest(
            allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
            start_date=dates[0],
            end_date=dates[-1],
            currency="USD",
            initial_capital=10_000,
            recurring_amount=0,
            frequency="monthly",
            strategy="dip_buy",
            strategy_params=StrategyParams(
                dip_tiers=[DipTier(drop_pct=10.0, buy_ratio=0.5)],
                dip_cooldown_days=5,
            ),
        )
    )
    # Triggers on day 1, day 6, day 11 -> 3 trades spaced >= 5 trading days apart
    trade_indices = [dates.index(t.date) for t in res.selected.trades]
    assert trade_indices == [1, 6, 11]


def test_multi_symbol_holiday_ffill_and_common_start_date_notice(tmp_path: Path):
    us_dates = _make_business_dates("2020-01-02", 20)
    # KR starts 5 days later and has a holiday on us_dates[10]
    kr_dates = [d for i, d in enumerate(us_dates[5:]) if i != 5]

    sim = _build_simulator(
        tmp_path,
        {
            "^GSPC": _df_from_closes(us_dates, [100.0 + i for i in range(len(us_dates))]),
            "^KS11": _df_from_closes(kr_dates, [2000.0 + i * 10 for i in range(len(kr_dates))]),
        },
    )

    res = sim.simulate(
        SimulateRequest(
            allocations=[
                AllocationItem(symbol="^GSPC", weight=0.6),
                AllocationItem(symbol="^KS11", weight=0.4),
            ],
            start_date=us_dates[0],
            end_date=us_dates[-1],
            currency="KRW",
            initial_capital=1_000_000,
            recurring_amount=100_000,
            frequency="daily",
            strategy="dca",
        )
    )

    # Effective start adjusted to KR's first date with notice
    assert res.effective_start_date == kr_dates[0]
    assert res.notice is not None and kr_dates[0] in res.notice

    # KR holiday (us_dates[10]) must NOT have a ^KS11 trade on that exact date; executes next open day
    kr_holiday = us_dates[10]
    assert not any(t.symbol == "^KS11" and t.date == kr_holiday for t in res.selected.trades)
    # Timeline still includes kr_holiday with valid ffill valuation and exact accounting
    holiday_pt = next(p for p in res.selected.timeline if p.date == kr_holiday)
    assert holiday_pt.equity == pytest.approx(
        sum(h.value for h in holiday_pt.holdings) + holiday_pt.cash, abs=0.05
    )


def test_validation_errors(tmp_path: Path):
    dates = _make_business_dates("2020-01-02", 10)
    sim = _build_simulator(tmp_path, {"^GSPC": _df_from_closes(dates, [100.0] * 10)})

    # Bad weights sum
    with pytest.raises(InvalidAllocationError):
        sim.simulate(
            SimulateRequest(
                allocations=[AllocationItem(symbol="^GSPC", weight=0.5)],
                start_date=dates[0],
                end_date=dates[-1],
            )
        )

    # Duplicate symbols
    with pytest.raises(InvalidAllocationError):
        sim.simulate(
            SimulateRequest(
                allocations=[
                    AllocationItem(symbol="^GSPC", weight=0.5),
                    AllocationItem(symbol="^GSPC", weight=0.5),
                ],
                start_date=dates[0],
                end_date=dates[-1],
            )
        )

    # Zero total capital
    with pytest.raises(InvalidSimulationParamsError):
        sim.simulate(
            SimulateRequest(
                allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
                start_date=dates[0],
                end_date=dates[-1],
                initial_capital=0,
                recurring_amount=0,
            )
        )

    # Start >= end
    with pytest.raises(InvalidDateRangeError):
        sim.simulate(
            SimulateRequest(
                allocations=[AllocationItem(symbol="^GSPC", weight=1.0)],
                start_date=dates[-1],
                end_date=dates[0],
            )
        )

    # Unknown symbol
    with pytest.raises(SymbolNotFoundError):
        sim.simulate(
            SimulateRequest(
                allocations=[AllocationItem(symbol="UNKNOWN_XYZ", weight=1.0)],
                start_date=dates[0],
                end_date=dates[-1],
            )
        )


def test_advanced_options_fees_interest_rebalancing_and_hybrid_dip(tmp_path: Path):
    dates = _make_business_dates("2020-01-02", 90)
    # Asset A surges, Asset B stays flat -> triggers rebalancing and take-profit
    closes_a = [100.0 + i * 2.5 for i in range(90)]
    closes_b = [100.0 for _ in range(90)]
    sim = _build_simulator(
        tmp_path,
        {
            "^GSPC": _df_from_closes(dates, closes_a),
            "^IXIC": _df_from_closes(dates, closes_b),
        },
    )

    res = sim.simulate(
        SimulateRequest(
            allocations=[
                AllocationItem(symbol="^GSPC", weight=0.5),
                AllocationItem(symbol="^IXIC", weight=0.5),
            ],
            start_date=dates[0],
            end_date=dates[-1],
            currency="KRW",
            initial_capital=1_000_000,
            recurring_amount=500_000,
            frequency="monthly",
            strategy="dip_buy",
            strategy_params=StrategyParams(dip_base_buy_ratio=0.3, dip_lookback_days=20),
            fee_bps=10.0,
            rebalance_freq="monthly",
            cash_interest_annual_pct=3.6,
            annual_contribution_growth_pct=5.0,
            take_profit_pct=40.0,
            take_profit_sell_ratio=0.5,
        )
    )

    s = res.selected.summary
    assert s.total_fees_paid > 0
    assert s.total_interest_earned > 0
    assert s.buy_count > 0  # hybrid base buy invested 30% even without crash
    assert any(t.reason == "dip_base" for t in res.selected.trades)
    assert s.rebalance_count >= 1 or s.sell_count >= 1
