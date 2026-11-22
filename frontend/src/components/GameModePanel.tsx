import React, { useState } from 'react';
import type { CurrencyType } from '../api/client';
import {
  GAME_SCENARIOS,
  computeLiveBattleLeaderboard,
  type GameScenario,
  type ManualGameState,
} from '../engine/manualGameEngine';
import { formatMoney, formatSignedPct } from '../engine/simulationSync';

export interface GameModePanelProps {
  open: boolean;
  loading: boolean;
  activeSymbol: string;
  activeSymbolName: string;
  startDate: string;
  endDate: string;
  currentDateStr: string | null;
  livePrice: number | null;
  game: ManualGameState | null;
  onStartScenario: (scenario: GameScenario) => void;
  onBuy: (ratio: number) => void;
  onSell: (ratio: number) => void;
  onFinishBattle: () => void;
  onResetToLobby: () => void;
  onClose: () => void;
}

export const GameModePanel: React.FC<GameModePanelProps> = ({
  open,
  loading,
  activeSymbol,
  activeSymbolName,
  startDate,
  endDate,
  currentDateStr,
  livePrice,
  game,
  onStartScenario,
  onBuy,
  onSell,
  onFinishBattle,
  onResetToLobby,
  onClose,
}) => {
  const [customCurrency, setCustomCurrency] = useState<CurrencyType>('KRW');
  const [customInitial, setCustomInitial] = useState<number>(10_000_000);
  const [customRecurring, setCustomRecurring] = useState<number>(1_000_000);

  if (!open) return null;

  const handleStartCustom = () => {
    if (!startDate || !endDate || startDate >= endDate) return;
    onStartScenario({
      id: 'custom',
      emoji: '🎯',
      name: `${activeSymbolName} 커스텀 블라인드 대결`,
      desc: `${startDate} ~ ${endDate}`,
      symbol: activeSymbol,
      startDate,
      endDate,
      currency: customCurrency,
      initialCapital: Math.max(0, customInitial),
      recurringAmount: Math.max(0, customRecurring),
      frequency: 'monthly',
    });
  };

  if (!game) {
    return (
      <aside className="sim-dock game-dock" aria-label="블라인드 게임 대결 패널">
        <div className="sim-dock-header">
          <div className="game-dock-title">
            <span>🎮 블라인드 투자 대결</span>
            <span className="game-blind-pill">VS 4 AI</span>
          </div>
          <button type="button" className="btn sm icon-only" onClick={onClose} title="패널 접기">
            ✕
          </button>
        </div>

        <div className="sim-dock-body">
          <div className="game-intro-box">
            <strong>미래를 가린 채 직접 매매해 AI 4종을 이겨보세요!</strong>
            <p>
              같은 초기 자금·같은 월급 입금 스케줄로 거치식·적립식·하락분할·이평선 AI와 실시간
              정면 승부를 펼칩니다. 단축키 <code>B</code>(50% 매수) · <code>S</code>(50% 매도)
            </p>
          </div>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>역사적 챌린지 시나리오 (원클릭 시작)</span>
            </div>
            <div className="game-scenario-list">
              {GAME_SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  className="game-scenario-card"
                  disabled={loading}
                  onClick={() => onStartScenario(sc)}
                >
                  <div className="game-scenario-top">
                    <span>
                      {sc.emoji} <strong>{sc.name}</strong>
                    </span>
                    <span className="game-scenario-period">
                      {sc.startDate.slice(0, 4)}~{sc.endDate.slice(0, 4)}
                    </span>
                  </div>
                  <p>{sc.desc}</p>
                </button>
              ))}
            </div>
          </section>

          <section className="sim-section">
            <div className="sim-section-head">
              <span>🎯 현재 차트 구간으로 커스텀 대결</span>
              <div className="segmented-group">
                <button
                  type="button"
                  className={`seg-btn ${customCurrency === 'KRW' ? 'active' : ''}`}
                  onClick={() => {
                    setCustomCurrency('KRW');
                    setCustomInitial(10_000_000);
                    setCustomRecurring(1_000_000);
                  }}
                >
                  ₩
                </button>
                <button
                  type="button"
                  className={`seg-btn ${customCurrency === 'USD' ? 'active' : ''}`}
                  onClick={() => {
                    setCustomCurrency('USD');
                    setCustomInitial(10_000);
                    setCustomRecurring(1_000);
                  }}
                >
                  $
                </button>
              </div>
            </div>
            <div className="game-custom-meta">
              <span>{activeSymbolName} ({activeSymbol})</span>
              <span>{startDate || '—'} ~ {endDate || '—'}</span>
            </div>
            <div className="sim-money-grid">
              <label className="sim-field">
                <span>초기 시드</span>
                <input
                  type="number"
                  className="sim-num-input"
                  min={0}
                  value={customInitial}
                  onChange={(e) => setCustomInitial(Number(e.target.value))}
                />
              </label>
              <label className="sim-field">
                <span>매월 입금</span>
                <input
                  type="number"
                  className="sim-num-input"
                  min={0}
                  value={customRecurring}
                  onChange={(e) => setCustomRecurring(Number(e.target.value))}
                />
              </label>
            </div>
            <button
              type="button"
              className="btn primary sim-cta-btn"
              disabled={loading || !startDate || !endDate || startDate >= endDate}
              onClick={handleStartCustom}
            >
              {loading ? '대결 준비 중...' : '🎮 현재 구간 블라인드 대결 시작'}
            </button>
          </section>
        </div>
      </aside>
    );
  }

  const px = livePrice && livePrice > 0 ? livePrice : game.avgCost;
  const holdingsVal = game.shares * px;
  const equity = holdingsVal + game.cash;
  const netProfit = equity - game.totalDeposited;
  const returnPct = game.totalDeposited > 0 ? (netProfit / game.totalDeposited) * 100 : 0;
  const unrealizedPct =
    game.shares > 1e-9 && game.avgCost > 0 ? ((px - game.avgCost) / game.avgCost) * 100 : 0;
  const leaderboard = computeLiveBattleLeaderboard(game, currentDateStr, livePrice);
  const playerRow = leaderboard.find((r) => r.isPlayer);
  const canBuy = Boolean(livePrice && livePrice > 0 && game.cash > 1);
  const canSell = Boolean(livePrice && livePrice > 0 && game.shares > 1e-9);

  return (
    <aside className="sim-dock game-dock" aria-label="블라인드 게임 대결 진행 패널">
      <div className="sim-dock-header">
        <div className="game-dock-title">
          <span>🎮 {game.symbolName}</span>
          <span className="game-blind-pill">BLIND #{playerRow?.rank ?? '-'}</span>
        </div>
        <button type="button" className="btn sm icon-only" onClick={onClose} title="패널 접기">
          ✕
        </button>
      </div>

      <div className="sim-dock-body">
        <div className="hud-hero-card game-hero">
          <div className="hud-hero-top">
            <span className="hud-strategy-pill">나의 수동 계좌</span>
            <span className="hud-date-tag">{currentDateStr ?? game.startDate}</span>
          </div>
          <div className="hud-equity-val">{formatMoney(equity, game.currency)}</div>
          <div className="hud-profit-row">
            <span className={netProfit >= 0 ? 'up' : 'down'}>
              {netProfit >= 0 ? '+' : ''}
              {formatMoney(netProfit, game.currency)} ({formatSignedPct(returnPct)})
            </span>
          </div>
          <div className="hud-sub-grid">
            <div>
              <span className="hud-sub-label">가용 현금</span>
              <strong>{formatMoney(game.cash, game.currency, true)}</strong>
            </div>
            <div>
              <span className="hud-sub-label">보유 평가 (평단 대비)</span>
              <strong className={unrealizedPct >= 0 ? 'up' : 'down'}>
                {formatMoney(holdingsVal, game.currency, true)} ({formatSignedPct(unrealizedPct)})
              </strong>
            </div>
          </div>
          {game.lastDepositNotice && (
            <div className="game-deposit-pill">
              💰 최근 입금: {game.lastDepositNotice.date} (+
              {formatMoney(game.lastDepositNotice.amount, game.currency, true)})
            </div>
          )}
        </div>

        <section className="sim-section game-order-deck">
          <div className="sim-section-head">
            <span>즉시 수동 매매</span>
            <span className="game-hotkey-hint">B: 50% 매수 · S: 50% 매도</span>
          </div>
          <div className="game-order-row">
            <button
              type="button"
              className="btn game-buy-btn"
              disabled={!canBuy}
              onClick={() => onBuy(0.25)}
            >
              매수 25%
            </button>
            <button
              type="button"
              className="btn game-buy-btn strong"
              disabled={!canBuy}
              onClick={() => onBuy(0.5)}
            >
              매수 50%
            </button>
            <button
              type="button"
              className="btn game-buy-btn allin"
              disabled={!canBuy}
              onClick={() => onBuy(1.0)}
            >
              풀매수
            </button>
          </div>
          <div className="game-order-row">
            <button
              type="button"
              className="btn game-sell-btn"
              disabled={!canSell}
              onClick={() => onSell(0.25)}
            >
              매도 25%
            </button>
            <button
              type="button"
              className="btn game-sell-btn strong"
              disabled={!canSell}
              onClick={() => onSell(0.5)}
            >
              매도 50%
            </button>
            <button
              type="button"
              className="btn game-sell-btn allout"
              disabled={!canSell}
              onClick={() => onSell(1.0)}
            >
              전량매도
            </button>
          </div>
        </section>

        <section className="sim-section">
          <div className="sim-section-head">
            <span>실시간 VS AI 순위표 (현재 시점 기준)</span>
          </div>
          <div className="game-lb-list">
            {leaderboard.map((row) => (
              <div key={row.id} className={`game-lb-row ${row.isPlayer ? 'player' : ''}`}>
                <span className="game-lb-rank">
                  {row.rank === 1 ? '🏆' : `#${row.rank}`}
                </span>
                <span className="game-lb-name">{row.label}</span>
                <span className="game-lb-eq">{formatMoney(row.equity, game.currency, true)}</span>
                <span className={`game-lb-ret ${row.returnPct >= 0 ? 'up' : 'down'}`}>
                  {formatSignedPct(row.returnPct)}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="sim-section">
          <div className="sim-section-head">
            <span>내 매매 기록 ({game.trades.length}건)</span>
          </div>
          <div className="hud-trades-list">
            {game.trades.length === 0 ? (
              <div className="hud-empty-trades">재생 중 원하는 타이밍에 매수·매도 버튼을 눌러보세요!</div>
            ) : (
              game.trades
                .slice(-10)
                .reverse()
                .map((tr) => (
                  <div key={tr.id} className="hud-trade-item">
                    <span
                      className="hud-trade-dot"
                      style={{ backgroundColor: tr.side === 'buy' ? '#38bdf8' : '#f472b6' }}
                    />
                    <div className="hud-trade-main">
                      <div className="hud-trade-top">
                        <strong>{tr.side === 'buy' ? '매수' : '매도'}</strong>
                        <span>{tr.date}</span>
                      </div>
                      <div className="hud-trade-sub">
                        체결가 {tr.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                        {tr.side === 'sell' && (
                          <>
                            {' · '}실현{' '}
                            <strong className={tr.realizedPnl >= 0 ? 'up' : 'down'}>
                              {tr.realizedPnl >= 0 ? '+' : ''}
                              {formatMoney(tr.realizedPnl, game.currency, true)}
                            </strong>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="hud-trade-amt">{formatMoney(tr.amount, game.currency, true)}</div>
                  </div>
                ))
            )}
          </div>
        </section>

        <div className="sim-cta-stack">
          <button type="button" className="btn primary sim-cta-btn" onClick={onFinishBattle}>
            🏁 대결 종료 & 5자 성적표 보기
          </button>
          <button type="button" className="btn sim-cta-btn" onClick={onResetToLobby}>
            다른 시나리오 선택
          </button>
        </div>
      </div>
    </aside>
  );
};
