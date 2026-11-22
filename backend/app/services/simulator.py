# backend/app/services/simulator.py
from dataclasses import dataclass
from datetime import date
import math
import pandas as pd

from app.models import (
    EndingCard,
    EndingGrade,
    EquityCurvePoint,
    FrequencyType,
    HoldingSnapshot,
    RebalanceFreqType,
    ResolvedAllocation,
    SelectedStrategyResult,
    SimulateRequest,
    SimulateResponse,
    SimulationSummary,
    StrategyComparisonItem,
    StrategyParams,
    StrategyType,
    TimelinePoint,
    TradeRecord,
)
from app.services.resolver import InvalidDateRangeError, MarketDataResolver


class InvalidAllocationError(Exception):
    pass


class InvalidSimulationParamsError(Exception):
    pass


STRATEGY_LABELS: dict[StrategyType, str] = {
    "dca": "정기 적립식 (DCA)",
    "lump_sum": "거치식 (Lump Sum)",
    "dip_buy": "고점 대비 하락 분할매수",
    "ma_weighted": "이평선 가중 분할매수",
}

ALL_STRATEGIES: tuple[StrategyType, ...] = ("dca", "lump_sum", "dip_buy", "ma_weighted")


def _parse_iso_date(value: str, label: str) -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise InvalidDateRangeError(f"{label} 형식이 올바르지 않습니다 (YYYY-MM-DD): {value}") from exc


def _reason_label(reason: str, ma_window: int) -> str:
    if reason == "initial":
        return "초기 시드 매수"
    if reason == "dca":
        return "정기 적립 매수"
    if reason == "dip_base":
        return "하이브리드 기본 적립"
    if reason == "lump_sum":
        return "거치식 일괄 매수"
    if reason.startswith("dip_-"):
        pct = reason[len("dip_-") :]
        return f"고점 -{pct} 하락 분할매수"
    if reason == "ma_above":
        return f"{ma_window}일 이평선 위 축소 매수"
    if reason == "ma_below":
        return f"{ma_window}일 이평선 아래 집중 매수"
    if reason == "ma_deep":
        return f"{ma_window}일 이평선 과매도 추가 매수"
    if reason == "rebalance_buy":
        return "정기 리밸런싱 매수"
    if reason == "rebalance_sell":
        return "정기 리밸런싱 매도"
    if reason == "take_profit":
        return "목표 수익률 익절"
    if reason == "stop_loss":
        return "손절 기준 발동"
    return reason


def _build_recurring_indices(calendar: list[str], frequency: FrequencyType) -> set[int]:
    if not calendar:
        return set()
    if frequency == "daily":
        return set(range(len(calendar)))
    indices: set[int] = {0}
    if frequency == "weekly":
        prev_key = date.fromisoformat(calendar[0]).isocalendar()[:2]
        for i in range(1, len(calendar)):
            cur_key = date.fromisoformat(calendar[i]).isocalendar()[:2]
            if cur_key != prev_key:
                indices.add(i)
                prev_key = cur_key
        return indices
    # monthly
    prev_ym = calendar[0][:7]
    for i in range(1, len(calendar)):
        cur_ym = calendar[i][:7]
        if cur_ym != prev_ym:
            indices.add(i)
            prev_ym = cur_ym
    return indices


def _build_rebalance_indices(calendar: list[str], rebalance_freq: RebalanceFreqType) -> set[int]:
    if rebalance_freq == "none" or len(calendar) < 2:
        return set()
    indices: set[int] = set()
    prev_y = int(calendar[0][:4])
    prev_m = int(calendar[0][5:7])
    prev_q = (prev_m - 1) // 3
    for i in range(1, len(calendar)):
        y = int(calendar[i][:4])
        m = int(calendar[i][5:7])
        q = (m - 1) // 3
        if rebalance_freq == "monthly" and (y, m) != (prev_y, prev_m):
            indices.add(i)
        elif rebalance_freq == "quarterly" and (y, q) != (prev_y, prev_q):
            indices.add(i)
        elif rebalance_freq == "yearly" and y != prev_y:
            indices.add(i)
        prev_y, prev_m, prev_q = y, m, q
    return indices


def _downsample_curve(timeline: list[TimelinePoint], max_points: int = 450) -> list[EquityCurvePoint]:
    n = len(timeline)
    if n <= max_points:
        return [
            EquityCurvePoint(date=p.date, equity=p.equity, deposited=p.deposited)
            for p in timeline
        ]
    step = (n - 1) / (max_points - 1)
    indices = sorted({min(n - 1, int(round(k * step))) for k in range(max_points)} | {0, n - 1})
    return [
        EquityCurvePoint(date=timeline[i].date, equity=timeline[i].equity, deposited=timeline[i].deposited)
        for i in indices
    ]


@dataclass
class _AlignedMarket:
    calendar: list[str]
    allocations: list[ResolvedAllocation]
    prices: dict[str, list[float]]
    is_open: dict[str, list[bool]]
    sma: dict[str, list[float]]
    effective_start: str
    effective_end: str
    notice: str | None


@dataclass
class _StrategyRun:
    summary: SimulationSummary
    timeline: list[TimelinePoint]
    trades: list[TradeRecord]


class PortfolioSimulator:
    """Multi-symbol portfolio & 4-strategy backtest engine using cached daily bars."""

    def __init__(self, resolver: MarketDataResolver) -> None:
        self.resolver = resolver

    def _validate_request(self, req: SimulateRequest) -> tuple[list[tuple[str, float]], StrategyParams]:
        if not req.allocations or len(req.allocations) > 10:
            raise InvalidAllocationError("포트폴리오는 1개 이상 10개 이하의 종목으로 구성해야 합니다.")

        seen: set[str] = set()
        raw_allocs: list[tuple[str, float]] = []
        weight_sum = 0.0
        for item in req.allocations:
            sym = item.symbol.strip().upper()
            if not sym:
                raise InvalidAllocationError("비어 있는 심볼이 포함되어 있습니다.")
            if sym in seen:
                raise InvalidAllocationError(f"중복된 심볼이 있습니다: {sym}")
            if not math.isfinite(item.weight) or item.weight <= 0:
                raise InvalidAllocationError(f"종목 '{sym}'의 비중은 0보다 커야 합니다.")
            seen.add(sym)
            raw_allocs.append((sym, float(item.weight)))
            weight_sum += float(item.weight)

        if abs(weight_sum - 1.0) > 0.005:
            raise InvalidAllocationError(f"포트폴리오 비중 합계는 100%여야 합니다 (현재 {weight_sum * 100:.1f}%).")
        norm_allocs = [(sym, w / weight_sum) for sym, w in raw_allocs]

        start_dt = _parse_iso_date(req.start_date, "시작일")
        end_dt = _parse_iso_date(req.end_date, "종료일")
        if start_dt >= end_dt:
            raise InvalidDateRangeError("시작일은 종료일보다 이전이어야 합니다.")

        if not math.isfinite(req.initial_capital) or req.initial_capital < 0:
            raise InvalidSimulationParamsError("초기 자금은 0 이상의 숫자여야 합니다.")
        if not math.isfinite(req.recurring_amount) or req.recurring_amount < 0:
            raise InvalidSimulationParamsError("정기 투입금은 0 이상의 숫자여야 합니다.")
        if req.initial_capital == 0 and req.recurring_amount == 0:
            raise InvalidSimulationParamsError("초기 자금과 정기 투입금 중 하나 이상은 0보다 커야 합니다.")
        if not (0 <= req.fee_bps <= 500):
            raise InvalidSimulationParamsError("수수료율은 0 ~ 500bps(5%) 사이여야 합니다.")
        if not (0 <= req.cash_interest_annual_pct <= 20):
            raise InvalidSimulationParamsError("대기 현금 연이율은 0 ~ 20% 사이여야 합니다.")
        if not (0 <= req.annual_contribution_growth_pct <= 50):
            raise InvalidSimulationParamsError("연간 적립 증액률은 0 ~ 50% 사이여야 합니다.")
        if req.take_profit_pct is not None and not (1 <= req.take_profit_pct <= 2000):
            raise InvalidSimulationParamsError("익절 기준은 1% ~ 2000% 사이여야 합니다.")
        if not (0.05 <= req.take_profit_sell_ratio <= 1.0):
            raise InvalidSimulationParamsError("익절 매도 비율은 5% ~ 100% 사이여야 합니다.")
        if req.stop_loss_pct is not None and not (1 <= req.stop_loss_pct <= 95):
            raise InvalidSimulationParamsError("손절 기준은 1% ~ 95% 사이여야 합니다.")

        params = req.strategy_params
        if not params.dip_tiers:
            raise InvalidSimulationParamsError("하락 분할매수 단계는 최소 1개 이상 설정해야 합니다.")
        for tier in params.dip_tiers:
            if not (0 < tier.drop_pct < 100):
                raise InvalidSimulationParamsError("하락률 조건은 0% 초과 100% 미만이어야 합니다.")
            if not (0 < tier.buy_ratio <= 1.0):
                raise InvalidSimulationParamsError("하락 매수 비율은 0 초과 1 이하(100%)여야 합니다.")
        if params.dip_cooldown_days < 0 or params.dip_cooldown_days > 250:
            raise InvalidSimulationParamsError("하락 매수 쿨다운은 0~250거래일 사이여야 합니다.")
        if params.dip_lookback_days is not None and not (5 <= params.dip_lookback_days <= 2500):
            raise InvalidSimulationParamsError("고점 기준 기간은 5~2500거래일 사이여야 합니다.")
        if not (0 <= params.dip_base_buy_ratio <= 0.95):
            raise InvalidSimulationParamsError("하이브리드 기본 매수 비율은 0~95% 사이여야 합니다.")
        if params.ma_window < 2 or params.ma_window > 500:
            raise InvalidSimulationParamsError("이동평균 기간은 2~500일 사이여야 합니다.")
        if not (0 <= params.ma_above_mult <= 5.0) or not (0 <= params.ma_below_mult <= 10.0):
            raise InvalidSimulationParamsError("이평선 가중 배수가 허용 범위를 벗어났습니다.")
        if not (0 <= params.ma_deep_cash_deploy_ratio <= 1.0):
            raise InvalidSimulationParamsError("이평선 과매도 추가 투입 비율은 0~100% 사이여야 합니다.")

        return norm_allocs, params

    def _align_market_data(
        self,
        norm_allocs: list[tuple[str, float]],
        start_date: str,
        end_date: str,
        ma_window: int,
    ) -> _AlignedMarket:
        resolved_allocs: list[ResolvedAllocation] = []
        dfs: dict[str, pd.DataFrame] = {}
        min_dates: list[str] = []
        max_dates: list[str] = []

        for sym, weight in norm_allocs:
            spec, df, _ = self.resolver.get_daily_dataframe(sym)
            resolved_allocs.append(ResolvedAllocation(symbol=spec.symbol, name=spec.name, weight=round(weight, 6)))
            dfs[spec.symbol] = df
            min_dates.append(str(df["date"].iloc[0]))
            max_dates.append(str(df["date"].iloc[-1]))

        effective_start = max(start_date, max(min_dates))
        effective_end = min(end_date, min(max_dates))
        if effective_start >= effective_end:
            raise InvalidDateRangeError(
                f"선택한 종목들의 공통 거래 구간({effective_start} ~ {effective_end})이 부족합니다."
            )

        notice: str | None = None
        if effective_start != start_date or effective_end != end_date:
            notice = (
                f"구성 종목의 상장일·최신일 차이로 시뮬레이션 기간이 "
                f"{effective_start} ~ {effective_end}로 자동 조정되었습니다."
            )

        date_union: set[str] = set()
        for df in dfs.values():
            sub = df[(df["date"] >= effective_start) & (df["date"] <= effective_end)]
            date_union.update(sub["date"].astype(str).tolist())

        calendar = sorted(date_union)
        if len(calendar) < 2:
            raise InvalidDateRangeError("지정한 기간에 최소 2거래일 이상의 데이터가 필요합니다.")

        prices: dict[str, list[float]] = {}
        is_open: dict[str, list[bool]] = {}
        sma_map: dict[str, list[float]] = {}

        for alloc in resolved_allocs:
            sym = alloc.symbol
            df = dfs[sym].sort_values("date").reset_index(drop=True)
            close_series = df["close"].astype(float)
            sma_series = close_series.rolling(window=ma_window, min_periods=1).mean()

            date_to_close = dict(zip(df["date"].astype(str), close_series.tolist()))
            date_to_sma = dict(zip(df["date"].astype(str), sma_series.tolist()))

            prior_df = df[df["date"] <= effective_start]
            if not prior_df.empty:
                last_close = float(prior_df["close"].iloc[-1])
                last_sma = float(sma_series.iloc[len(prior_df) - 1])
            else:
                last_close = float(df["close"].iloc[0])
                last_sma = float(sma_series.iloc[0])

            sym_prices: list[float] = []
            sym_open: list[bool] = []
            sym_sma: list[float] = []
            for d_str in calendar:
                if d_str in date_to_close:
                    last_close = date_to_close[d_str]
                    last_sma = date_to_sma[d_str]
                    sym_open.append(True)
                else:
                    sym_open.append(False)
                sym_prices.append(last_close)
                sym_sma.append(last_sma)

            prices[sym] = sym_prices
            is_open[sym] = sym_open
            sma_map[sym] = sym_sma

        return _AlignedMarket(
            calendar=calendar,
            allocations=resolved_allocs,
            prices=prices,
            is_open=is_open,
            sma=sma_map,
            effective_start=effective_start,
            effective_end=effective_end,
            notice=notice,
        )

    def _run_strategy(
        self,
        strategy: StrategyType,
        market: _AlignedMarket,
        req: SimulateRequest,
        recurring_amounts_by_idx: dict[int, float],
        rebalance_indices: set[int],
        total_planned_capital: float,
        params: StrategyParams,
    ) -> _StrategyRun:
        symbols = [a.symbol for a in market.allocations]
        weights = {a.symbol: a.weight for a in market.allocations}
        sorted_tiers = sorted(params.dip_tiers, key=lambda t: t.drop_pct)
        fee_rate = req.fee_bps / 10_000.0
        daily_interest_rate = (req.cash_interest_annual_pct / 100.0) / 252.0

        shares: dict[str, float] = {s: 0.0 for s in symbols}
        cost_basis: dict[str, float] = {s: 0.0 for s in symbols}
        pending_cash: dict[str, float] = {s: 0.0 for s in symbols}
        pending_reason: dict[str, str] = {s: "dca" for s in symbols}

        free_cash = 0.0
        total_deposited = 0.0
        total_fees_paid = 0.0
        total_interest_earned = 0.0
        rebalance_count = 0
        trades: list[TradeRecord] = []
        timeline: list[TimelinePoint] = []

        base_prices = {s: market.prices[s][0] for s in symbols}
        index_history: list[float] = []
        index_peak = 1.0
        last_dip_day: int | None = None
        last_tp_sl_day: int | None = None

        peak_equity = 0.0
        peak_date = market.calendar[0]
        max_drawdown_pct = 0.0
        trough_date = market.calendar[0]

        def execute_buy(day_idx: int, sym: str, amount: float, reason: str) -> None:
            nonlocal free_cash, total_fees_paid
            if amount <= 1e-9:
                return
            spend = min(amount, free_cash)
            if spend <= 1e-9:
                return
            free_cash -= spend
            if market.is_open[sym][day_idx]:
                price = market.prices[sym][day_idx]
                fee = spend * fee_rate
                net_spend = max(0.0, spend - fee)
                qty = net_spend / price
                shares[sym] += qty
                cost_basis[sym] += spend
                total_fees_paid += fee
                trades.append(
                    TradeRecord(
                        date=market.calendar[day_idx],
                        symbol=sym,
                        side="buy",
                        amount=round(spend, 2),
                        price=round(price, 4),
                        shares=round(qty, 6),
                        fee=round(fee, 2),
                        reason=reason,
                        reason_label=_reason_label(reason, params.ma_window),
                    )
                )
            else:
                pending_cash[sym] += spend
                pending_reason[sym] = reason

        def execute_sell_shares(day_idx: int, sym: str, qty_to_sell: float, reason: str) -> None:
            nonlocal free_cash, total_fees_paid
            qty = min(qty_to_sell, shares[sym])
            if qty <= 1e-9 or not market.is_open[sym][day_idx]:
                return
            price = market.prices[sym][day_idx]
            gross = qty * price
            fee = gross * fee_rate
            net_proceeds = max(0.0, gross - fee)
            ratio = qty / shares[sym] if shares[sym] > 1e-9 else 1.0
            cost_basis[sym] = max(0.0, cost_basis[sym] * (1.0 - ratio))
            shares[sym] = max(0.0, shares[sym] - qty)
            free_cash += net_proceeds
            total_fees_paid += fee
            trades.append(
                TradeRecord(
                    date=market.calendar[day_idx],
                    symbol=sym,
                    side="sell",
                    amount=round(gross, 2),
                    price=round(price, 4),
                    shares=round(qty, 6),
                    fee=round(fee, 2),
                    reason=reason,
                    reason_label=_reason_label(reason, params.ma_window),
                )
            )

        def flush_pending(day_idx: int) -> None:
            nonlocal total_fees_paid
            for sym in symbols:
                queued = pending_cash[sym]
                if queued > 1e-9 and market.is_open[sym][day_idx]:
                    price = market.prices[sym][day_idx]
                    fee = queued * fee_rate
                    net_spend = max(0.0, queued - fee)
                    qty = net_spend / price
                    shares[sym] += qty
                    cost_basis[sym] += queued
                    total_fees_paid += fee
                    pending_cash[sym] = 0.0
                    reason = pending_reason[sym]
                    trades.append(
                        TradeRecord(
                            date=market.calendar[day_idx],
                            symbol=sym,
                            side="buy",
                            amount=round(queued, 2),
                            price=round(price, 4),
                            shares=round(qty, 6),
                            fee=round(fee, 2),
                            reason=reason,
                            reason_label=_reason_label(reason, params.ma_window),
                        )
                    )

        for i, d_str in enumerate(market.calendar):
            # Accrue daily CMA/MMF cash interest on idle cash
            if i > 0 and daily_interest_rate > 0 and free_cash > 1e-6:
                interest = free_cash * daily_interest_rate
                free_cash += interest
                total_interest_earned += interest

            flush_pending(i)

            # Determine deposit on day i
            if strategy == "lump_sum":
                deposit = total_planned_capital if i == 0 else 0.0
            else:
                deposit = (req.initial_capital if i == 0 else 0.0) + recurring_amounts_by_idx.get(i, 0.0)

            if deposit > 0:
                free_cash += deposit
                total_deposited += deposit

            # Strategy buy logic
            if strategy == "lump_sum":
                if deposit > 0:
                    for sym in symbols:
                        execute_buy(i, sym, deposit * weights[sym], "lump_sum")
            elif strategy == "dca":
                if deposit > 0:
                    reason = "initial" if (i == 0 and req.initial_capital > 0) else "dca"
                    for sym in symbols:
                        execute_buy(i, sym, deposit * weights[sym], reason)
            elif strategy == "dip_buy":
                # Hybrid base buy on deposit days (0% = pure dip-buy, >0% = base DCA + dip dry-powder)
                if deposit > 0 and params.dip_base_buy_ratio > 0:
                    base_deploy = deposit * params.dip_base_buy_ratio
                    for sym in symbols:
                        execute_buy(i, sym, base_deploy * weights[sym], "dip_base")

                idx_val = sum(weights[s] * (market.prices[s][i] / base_prices[s]) for s in symbols)
                index_history.append(idx_val)
                if params.dip_lookback_days is not None:
                    win_start = max(0, len(index_history) - params.dip_lookback_days)
                    ref_peak = max(index_history[win_start:])
                else:
                    if idx_val > index_peak:
                        index_peak = idx_val
                    ref_peak = index_peak
                idx_dd_pct = ((idx_val / ref_peak) - 1.0) * 100.0 if ref_peak > 0 else 0.0

                cooldown_ok = last_dip_day is None or (i - last_dip_day) >= params.dip_cooldown_days
                if free_cash > 1e-6 and cooldown_ok:
                    triggered = None
                    for tier in sorted_tiers:
                        if idx_dd_pct <= -tier.drop_pct + 1e-9:
                            triggered = tier
                    if triggered is not None:
                        deploy = free_cash * triggered.buy_ratio
                        reason = f"dip_-{triggered.drop_pct:g}%"
                        for sym in symbols:
                            execute_buy(i, sym, deploy * weights[sym], reason)
                        last_dip_day = i
            elif strategy == "ma_weighted":
                if deposit > 0 and free_cash > 1e-9:
                    desired: dict[str, float] = {}
                    reasons: dict[str, str] = {}
                    for sym in symbols:
                        base_alloc = deposit * weights[sym]
                        if market.prices[sym][i] >= market.sma[sym][i]:
                            desired[sym] = base_alloc * params.ma_above_mult
                            reasons[sym] = "ma_above"
                        else:
                            desired[sym] = base_alloc * params.ma_below_mult
                            reasons[sym] = "ma_below"
                    total_desired = sum(desired.values())
                    if total_desired > 1e-9:
                        scale = min(1.0, free_cash / total_desired)
                        for sym in symbols:
                            amt = desired[sym] * scale
                            if amt > 1e-9:
                                execute_buy(i, sym, amt, reasons[sym])
                # Deep oversold below MA extra dry-powder deployment
                if params.ma_deep_cash_deploy_ratio > 0 and free_cash > 1e-6:
                    deep_syms = [
                        sym
                        for sym in symbols
                        if market.sma[sym][i] > 0
                        and ((market.prices[sym][i] / market.sma[sym][i]) - 1.0) * 100.0
                        <= -params.ma_deep_drop_pct
                    ]
                    if deep_syms and (last_dip_day is None or (i - last_dip_day) >= max(5, params.dip_cooldown_days)):
                        deploy = free_cash * params.ma_deep_cash_deploy_ratio
                        w_sum = sum(weights[s] for s in deep_syms)
                        for sym in deep_syms:
                            execute_buy(i, sym, deploy * (weights[sym] / w_sum), "ma_deep")
                        last_dip_day = i

            # Periodic portfolio rebalancing (for multi-asset portfolios)
            if len(symbols) > 1 and i in rebalance_indices:
                total_holdings = sum(shares[s] * market.prices[s][i] for s in symbols)
                if total_holdings > 1e-6 and all(market.is_open[s][i] for s in symbols):
                    rebalanced = False
                    # First sell overweight positions
                    for sym in symbols:
                        cur_val = shares[sym] * market.prices[sym][i]
                        target_val = total_holdings * weights[sym]
                        diff = cur_val - target_val
                        if diff > total_holdings * 0.01:
                            execute_sell_shares(i, sym, diff / market.prices[sym][i], "rebalance_sell")
                            rebalanced = True
                    # Then buy underweight positions with raised proceeds
                    for sym in symbols:
                        cur_val = shares[sym] * market.prices[sym][i]
                        target_val = total_holdings * weights[sym]
                        deficit = target_val - cur_val
                        if deficit > total_holdings * 0.01 and free_cash > 1e-6:
                            execute_buy(i, sym, min(deficit, free_cash), "rebalance_buy")
                            rebalanced = True
                    if rebalanced:
                        rebalance_count += 1

            # Optional Take-Profit / Stop-Loss rules (with 20-day cooldown)
            if (req.take_profit_pct is not None or req.stop_loss_pct is not None) and (
                last_tp_sl_day is None or (i - last_tp_sl_day) >= 20
            ):
                tot_val = sum(shares[s] * market.prices[s][i] for s in symbols)
                tot_cb = sum(cost_basis[s] for s in symbols)
                if tot_cb > 1e-6 and tot_val > 1e-6:
                    unrealized_pct = ((tot_val - tot_cb) / tot_cb) * 100.0
                    if req.take_profit_pct is not None and unrealized_pct >= req.take_profit_pct:
                        for sym in symbols:
                            execute_sell_shares(i, sym, shares[sym] * req.take_profit_sell_ratio, "take_profit")
                        last_tp_sl_day = i
                    elif req.stop_loss_pct is not None and unrealized_pct <= -req.stop_loss_pct:
                        for sym in symbols:
                            execute_sell_shares(i, sym, shares[sym], "stop_loss")
                        last_tp_sl_day = i

            # Daily valuation snapshot
            holdings: list[HoldingSnapshot] = []
            holdings_val = 0.0
            for sym in symbols:
                px = market.prices[sym][i]
                val = shares[sym] * px
                holdings_val += val
                cb = cost_basis[sym]
                h_ret = ((val - cb) / cb * 100.0) if cb > 1e-9 else 0.0
                holdings.append(
                    HoldingSnapshot(
                        symbol=sym,
                        shares=round(shares[sym], 6),
                        price=round(px, 4),
                        value=round(val, 2),
                        cost_basis=round(cb, 2),
                        return_pct=round(h_ret, 2),
                    )
                )

            total_cash = free_cash + sum(pending_cash.values())
            equity = holdings_val + total_cash
            ret_pct = ((equity - total_deposited) / total_deposited * 100.0) if total_deposited > 1e-9 else 0.0

            if equity > peak_equity:
                peak_equity = equity
                peak_date = d_str
            dd_pct = ((equity - peak_equity) / peak_equity * 100.0) if peak_equity > 1e-9 else 0.0
            if dd_pct < max_drawdown_pct:
                max_drawdown_pct = dd_pct
                trough_date = d_str

            timeline.append(
                TimelinePoint(
                    date=d_str,
                    equity=round(equity, 2),
                    deposited=round(total_deposited, 2),
                    cash=round(total_cash, 2),
                    return_pct=round(ret_pct, 2),
                    drawdown_pct=round(dd_pct, 2),
                    holdings=holdings,
                )
            )

        final_point = timeline[-1]
        final_equity = final_point.equity
        final_cash = final_point.cash
        deposited = round(total_deposited, 2)
        net_profit = round(final_equity - deposited, 2)
        total_return_pct = round(((final_equity - deposited) / deposited * 100.0) if deposited > 0 else 0.0, 2)

        span_days = max(1, (date.fromisoformat(market.effective_end) - date.fromisoformat(market.effective_start)).days)
        years = max(span_days / 365.25, 30.0 / 365.25)
        if deposited > 0 and final_equity > 0:
            cagr_pct = round((((final_equity / deposited) ** (1.0 / years)) - 1.0) * 100.0, 2)
        else:
            cagr_pct = -100.0

        buy_count = sum(1 for t in trades if t.side == "buy")
        sell_count = sum(1 for t in trades if t.side == "sell")

        summary = SimulationSummary(
            strategy=strategy,
            strategy_label=STRATEGY_LABELS[strategy],
            total_deposited=deposited,
            final_equity=final_equity,
            final_cash=final_cash,
            net_profit=net_profit,
            total_return_pct=total_return_pct,
            cagr_pct=cagr_pct,
            max_drawdown_pct=round(max_drawdown_pct, 2),
            buy_count=buy_count,
            sell_count=sell_count,
            rebalance_count=rebalance_count,
            total_fees_paid=round(total_fees_paid, 2),
            total_interest_earned=round(total_interest_earned, 2),
            peak_date=peak_date,
            peak_equity=round(peak_equity, 2),
            trough_date=trough_date,
            trough_drawdown_pct=round(max_drawdown_pct, 2),
            win_vs_dca_pct=0.0,
        )
        return _StrategyRun(summary=summary, timeline=timeline, trades=trades)

    @staticmethod
    def _evaluate_ending(
        summary: SimulationSummary,
        effective_start: str,
        effective_end: str,
    ) -> EndingCard:
        ret = summary.total_return_pct
        cagr = summary.cagr_pct
        mdd = summary.max_drawdown_pct
        vs_dca = summary.win_vs_dca_pct
        cash_ratio = (summary.final_cash / summary.final_equity) if summary.final_equity > 0 else 0.0

        if (ret >= 100.0 and cagr >= 12.0) or ret >= 200.0:
            grade: EndingGrade = "S"
        elif ret >= 40.0 and cagr >= 7.0:
            grade = "A"
        elif ret >= 10.0 and cagr >= 2.0:
            grade = "B"
        elif ret >= -10.0:
            grade = "C"
        else:
            grade = "D"

        if summary.strategy == "dip_buy" and cash_ratio >= 0.45 and vs_dca < 0:
            title = "현금 대기의 역설"
        elif summary.strategy == "dip_buy" and vs_dca >= 5.0:
            title = "폭락장의 포식자"
        elif summary.strategy == "ma_weighted" and vs_dca >= 3.0:
            title = "이평선 스나이퍼"
        elif summary.strategy == "lump_sum" and grade in ("S", "A"):
            title = "야수의 심장, 올인 마스터"
        elif summary.strategy == "dca" and grade in ("S", "A"):
            title = "꾸준한 적립의 승리자"
        elif mdd <= -35.0 and ret > 0:
            title = "강철 멘탈의 생존자"
        else:
            default_titles: dict[EndingGrade, str] = {
                "S": "전설의 복리 마스터",
                "A": "숙련된 타임머신 투자자",
                "B": "안정적 자산 설계자",
                "C": "버티기의 미학",
                "D": "역사의 수업료",
            }
            title = default_titles[grade]

        multiple = (summary.final_equity / summary.total_deposited) if summary.total_deposited > 0 else 0.0
        subtitle = (
            f"{effective_start} ~ {effective_end} 구간에서 {summary.strategy_label} 전략으로 "
            f"원금 대비 {multiple:.2f}배({ret:+.2f}%)를 기록했습니다."
        )

        highlights: list[str] = []
        if summary.strategy != "dca":
            sign = "+" if vs_dca >= 0 else ""
            highlights.append(f"정기 적립식(DCA) 대비 {sign}{vs_dca:.2f}%p 차이")
        else:
            highlights.append(f"총 {summary.buy_count}회 기계적 분할 체결 완주")
        highlights.append(f"연평균 수익률(CAGR) {cagr:+.2f}% · 최대 낙폭(MDD) {mdd:.2f}%")
        if summary.rebalance_count > 0:
            highlights.append(f"정기 리밸런싱 {summary.rebalance_count}회 실행")
        if summary.total_interest_earned > 0:
            highlights.append(f"대기 현금 CMA 이자 누적 +{summary.total_interest_earned:,.0f}")
        elif cash_ratio >= 0.2:
            highlights.append(f"종료 시점 미투입 대기 현금 비중 {cash_ratio * 100:.1f}%")
        else:
            highlights.append(f"최고 평가 시점 {summary.peak_date} · 최저 낙폭 시점 {summary.trough_date}")

        return EndingCard(grade=grade, title=title, subtitle=subtitle, highlights=highlights)

    def simulate(self, req: SimulateRequest) -> SimulateResponse:
        norm_allocs, params = self._validate_request(req)
        market = self._align_market_data(norm_allocs, req.start_date, req.end_date, params.ma_window)
        recurring_indices = _build_recurring_indices(market.calendar, req.frequency)
        rebalance_indices = _build_rebalance_indices(market.calendar, req.rebalance_freq)

        start_year = int(market.calendar[0][:4])
        growth_rate = req.annual_contribution_growth_pct / 100.0
        recurring_amounts_by_idx: dict[int, float] = {}
        for idx in recurring_indices:
            years_elapsed = max(0, int(market.calendar[idx][:4]) - start_year)
            scaled = req.recurring_amount * ((1.0 + growth_rate) ** years_elapsed)
            recurring_amounts_by_idx[idx] = scaled

        total_planned_capital = req.initial_capital + sum(recurring_amounts_by_idx.values())
        if total_planned_capital <= 0:
            raise InvalidSimulationParamsError("선택한 기간 내 총 투입 예정금이 0입니다.")

        runs: dict[StrategyType, _StrategyRun] = {}
        for strat in ALL_STRATEGIES:
            runs[strat] = self._run_strategy(
                strategy=strat,
                market=market,
                req=req,
                recurring_amounts_by_idx=recurring_amounts_by_idx,
                rebalance_indices=rebalance_indices,
                total_planned_capital=total_planned_capital,
                params=params,
            )

        dca_return = runs["dca"].summary.total_return_pct
        for strat in ALL_STRATEGIES:
            runs[strat].summary.win_vs_dca_pct = round(runs[strat].summary.total_return_pct - dca_return, 2)

        ranked_strategies = sorted(
            ALL_STRATEGIES,
            key=lambda s: (runs[s].summary.final_equity, runs[s].summary.cagr_pct),
            reverse=True,
        )
        comparisons = [
            StrategyComparisonItem(
                rank=idx + 1,
                summary=runs[strat].summary,
                equity_curve=_downsample_curve(runs[strat].timeline),
            )
            for idx, strat in enumerate(ranked_strategies)
        ]

        selected_run = runs[req.strategy]
        ending = self._evaluate_ending(selected_run.summary, market.effective_start, market.effective_end)

        return SimulateResponse(
            currency=req.currency,
            effective_start_date=market.effective_start,
            effective_end_date=market.effective_end,
            notice=market.notice,
            allocations=market.allocations,
            selected=SelectedStrategyResult(
                summary=selected_run.summary,
                ending=ending,
                timeline=selected_run.timeline,
                trades=selected_run.trades,
            ),
            comparisons=comparisons,
        )
