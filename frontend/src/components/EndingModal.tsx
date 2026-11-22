import React, { useEffect } from 'react';
import type { SimulateResponse, StrategyType } from '../api/client';
import type { PlayerBattleResult } from '../engine/manualGameEngine';
import { formatMoney, formatSignedPct } from '../engine/simulationSync';

export interface EndingModalProps {
  simulation: SimulateResponse;
  playerBattle?: PlayerBattleResult | null;
  onReplayFromStart: () => void;
  onEditStrategy: () => void;
  onClose: () => void;
}

const STRATEGY_COLORS: Record<StrategyType, string> = {
  lump_sum: '#f97316',
  dca: '#10b981',
  dip_buy: '#f59e0b',
  ma_weighted: '#a855f7',
};

const GRADE_STYLE: Record<string, { bg: string; glow: string }> = {
  S: { bg: 'linear-gradient(135deg, #f59e0b, #ef4444)', glow: 'rgba(245, 158, 11, 0.5)' },
  A: { bg: 'linear-gradient(135deg, #10b981, #059669)', glow: 'rgba(16, 185, 129, 0.45)' },
  B: { bg: 'linear-gradient(135deg, #3b82f6, #2563eb)', glow: 'rgba(59, 130, 246, 0.45)' },
  C: { bg: 'linear-gradient(135deg, #64748b, #475569)', glow: 'rgba(100, 116, 139, 0.35)' },
  D: { bg: 'linear-gradient(135deg, #f43f5e, #be123c)', glow: 'rgba(244, 63, 94, 0.45)' },
};

export const EndingModal: React.FC<EndingModalProps> = ({
  simulation,
  playerBattle = null,
  onReplayFromStart,
  onEditStrategy,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { selected, comparisons, currency, effective_start_date, effective_end_date } = simulation;
  const { summary } = selected;
  const ending = playerBattle ? playerBattle.ending : selected.ending;
  const heroFinalEquity = playerBattle ? playerBattle.finalEquity : summary.final_equity;
  const heroDeposited = playerBattle ? playerBattle.totalDeposited : summary.total_deposited;
  const heroNetProfit = playerBattle ? playerBattle.netProfit : summary.net_profit;
  const heroReturnPct = playerBattle ? playerBattle.totalReturnPct : summary.total_return_pct;
  const heroCagrPct = playerBattle ? playerBattle.cagrPct : summary.cagr_pct;
  const heroMddPct = playerBattle ? playerBattle.maxDrawdownPct : summary.max_drawdown_pct;
  const multiple = heroDeposited > 0 ? heroFinalEquity / heroDeposited : 0;
  const gradeStyle = GRADE_STYLE[ending.grade] ?? GRADE_STYLE.B;

  // Build SVG equity comparison curves
  const svgW = 680;
  const svgH = 210;
  const padL = 68;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  let maxVal = 1;
  for (const comp of comparisons) {
    for (const pt of comp.equity_curve) {
      if (pt.equity > maxVal) maxVal = pt.equity;
      if (pt.deposited > maxVal) maxVal = pt.deposited;
    }
  }
  if (playerBattle) {
    for (const pt of playerBattle.equityCurve) {
      if (pt.equity > maxVal) maxVal = pt.equity;
    }
  }
  maxVal *= 1.06;

  const toPolyline = (
    points: Array<{ equity: number; deposited: number }>,
    key: 'equity' | 'deposited'
  ): string => {
    if (points.length === 0) return '';
    return points
      .map((pt, idx) => {
        const x = padL + (points.length === 1 ? plotW : (idx / (points.length - 1)) * plotW);
        const y = padT + plotH - (pt[key] / maxVal) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  // Use DCA curve for principal baseline (steady ramp)
  const dcaComp = comparisons.find((c) => c.summary.strategy === 'dca') ?? comparisons[0];
  const depositedLine = dcaComp ? toPolyline(dcaComp.equity_curve, 'deposited') : '';
  const yTicks = [0, 0.33, 0.66, 1.0];

  type TableRow = {
    id: string;
    label: string;
    color: string;
    isSelected: boolean;
    isPlayer: boolean;
    finalEquity: number;
    totalReturnPct: number;
    cagrPct: number;
    mddPct: number;
    winVsDcaPct: number;
    isDca: boolean;
    tradeText: string;
    rank: number;
  };

  const unsortedRows: Array<Omit<TableRow, 'rank'>> = comparisons.map((c) => ({
    id: c.summary.strategy,
    label: c.summary.strategy_label,
    color: STRATEGY_COLORS[c.summary.strategy],
    isSelected: !playerBattle && c.summary.strategy === summary.strategy,
    isPlayer: false,
    finalEquity: c.summary.final_equity,
    totalReturnPct: c.summary.total_return_pct,
    cagrPct: c.summary.cagr_pct,
    mddPct: c.summary.max_drawdown_pct,
    winVsDcaPct: c.summary.win_vs_dca_pct,
    isDca: c.summary.strategy === 'dca',
    tradeText: `${c.summary.buy_count}회`,
  }));

  if (playerBattle) {
    unsortedRows.push({
      id: 'player',
      label: '🎮 나의 수동 매매 (Player)',
      color: '#38bdf8',
      isSelected: true,
      isPlayer: true,
      finalEquity: playerBattle.finalEquity,
      totalReturnPct: playerBattle.totalReturnPct,
      cagrPct: playerBattle.cagrPct,
      mddPct: playerBattle.maxDrawdownPct,
      winVsDcaPct: playerBattle.winVsDcaPct,
      isDca: false,
      tradeText: `매수 ${playerBattle.buyCount} / 매도 ${playerBattle.sellCount}`,
    });
  }

  unsortedRows.sort((a, b) => b.finalEquity - a.finalEquity);
  const rankedRows: TableRow[] = unsortedRows.map((row, idx) => ({ ...row, rank: idx + 1 }));

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="시뮬레이션 결말 리포트">
      <div className="ending-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ending-banner">
          <div
            className="ending-grade-badge"
            style={{ background: gradeStyle.bg, boxShadow: `0 0 28px ${gradeStyle.glow}` }}
          >
            <span className="ending-grade-label">RANK</span>
            <strong>{ending.grade}</strong>
          </div>

          <div className="ending-banner-text">
            <div className="ending-period-pill">
              {effective_start_date} ~ {effective_end_date} ·{' '}
              {playerBattle ? '🎮 블라인드 수동 대결 vs AI 4종' : summary.strategy_label}
            </div>
            <h2>{ending.title}</h2>
            <p>{ending.subtitle}</p>
            <div className="ending-highlights">
              {ending.highlights.map((h, i) => (
                <span key={i} className="ending-highlight-chip">
                  {h}
                </span>
              ))}
            </div>
          </div>

          <button type="button" className="btn sm icon-only ending-close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="ending-kpi-grid">
          <div className="ending-kpi-card">
            <span className="kpi-label">최종 평가자산</span>
            <strong className="kpi-value">{formatMoney(heroFinalEquity, currency)}</strong>
            <span className="kpi-sub">
              {playerBattle
                ? `5자 대결 ${playerBattle.rank}위 · 원금 ${multiple.toFixed(2)}배`
                : `원금 대비 ${multiple.toFixed(2)}배`}
            </span>
          </div>
          <div className="ending-kpi-card">
            <span className="kpi-label">순수익 (총 수익률)</span>
            <strong className={`kpi-value ${heroNetProfit >= 0 ? 'up' : 'down'}`}>
              {heroNetProfit >= 0 ? '+' : ''}
              {formatMoney(heroNetProfit, currency, true)}
            </strong>
            <span className={`kpi-sub ${heroReturnPct >= 0 ? 'up' : 'down'}`}>
              {formatSignedPct(heroReturnPct)}
            </span>
          </div>
          <div className="ending-kpi-card">
            <span className="kpi-label">연평균 수익률 (CAGR)</span>
            <strong className={`kpi-value ${heroCagrPct >= 0 ? 'up' : 'down'}`}>
              {formatSignedPct(heroCagrPct)}
            </strong>
            <span className="kpi-sub">
              {playerBattle
                ? `매수 ${playerBattle.buyCount}회 · 매도 ${playerBattle.sellCount}회`
                : `총 체결 ${summary.buy_count}회`}
            </span>
          </div>
          <div className="ending-kpi-card">
            <span className="kpi-label">최대 낙폭 (MDD)</span>
            <strong className="kpi-value down">{heroMddPct.toFixed(2)}%</strong>
            <span className="kpi-sub">
              {playerBattle
                ? `실현손익 ${formatMoney(playerBattle.realizedPnl, currency, true)}`
                : `최저점 ${summary.trough_date}`}
            </span>
          </div>
        </div>

        <div className="ending-chart-box">
          <div className="ending-section-head">
            <h3>
              {playerBattle
                ? '나의 수동 매매 vs AI 4종 자산 성장 곡선 비교'
                : '4종 전략 자산 성장 곡선 비교'}
            </h3>
            <div className="ending-legend">
              <span className="legend-item">
                <i className="legend-dash" /> 투입원금
              </span>
              {playerBattle && (
                <span className="legend-item">
                  <i className="legend-swatch" style={{ background: '#38bdf8' }} />
                  🎮 나의 수동 매매
                </span>
              )}
              {comparisons.map((c) => (
                <span key={c.summary.strategy} className="legend-item">
                  <i
                    className="legend-swatch"
                    style={{ background: STRATEGY_COLORS[c.summary.strategy] }}
                  />
                  {c.summary.strategy_label}
                </span>
              ))}
            </div>
          </div>

          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="ending-svg" preserveAspectRatio="none">
            {yTicks.map((ratio) => {
              const y = padT + plotH - ratio * plotH;
              const val = maxVal * ratio;
              return (
                <g key={ratio}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={svgW - padR}
                    y2={y}
                    stroke="rgba(148,163,184,0.12)"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="#7c8ba1"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatMoney(val, currency, true)}
                  </text>
                </g>
              );
            })}

            {depositedLine && (
              <polyline
                fill="none"
                stroke="#64748b"
                strokeWidth="1.4"
                strokeDasharray="4 4"
                points={depositedLine}
              />
            )}

            {comparisons.map((c) => {
              const isSelected = !playerBattle && c.summary.strategy === summary.strategy;
              return (
                <polyline
                  key={c.summary.strategy}
                  fill="none"
                  stroke={STRATEGY_COLORS[c.summary.strategy]}
                  strokeWidth={isSelected ? 2.8 : 1.5}
                  strokeOpacity={isSelected ? 1 : 0.72}
                  points={toPolyline(c.equity_curve, 'equity')}
                />
              );
            })}

            {playerBattle && playerBattle.equityCurve.length > 0 && (
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="3.2"
                points={toPolyline(playerBattle.equityCurve, 'equity')}
              />
            )}

            <text x={padL} y={svgH - 6} fill="#7c8ba1" fontSize="10" fontFamily="JetBrains Mono, monospace">
              {effective_start_date}
            </text>
            <text
              x={svgW - padR}
              y={svgH - 6}
              textAnchor="end"
              fill="#7c8ba1"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {effective_end_date}
            </text>
          </svg>
        </div>

        <div className="ending-table-box">
          <div className="ending-section-head">
            <h3>
              {playerBattle
                ? `5자 통합 대결 성적표 (동일 투입금 ${formatMoney(heroDeposited, currency, true)})`
                : `다른 전략을 썼다면? (동일 총 투입금 ${formatMoney(heroDeposited, currency, true)})`}
            </h3>
          </div>
          <table className="ending-table">
            <thead>
              <tr>
                <th>순위</th>
                <th>전략 / 플레이어</th>
                <th>최종 자산</th>
                <th>총 수익률</th>
                <th>CAGR</th>
                <th>MDD</th>
                <th>DCA 대비</th>
                <th>체결</th>
              </tr>
            </thead>
            <tbody>
              {rankedRows.map((r) => (
                <tr key={r.id} className={r.isSelected ? 'selected-row' : ''}>
                  <td>
                    {r.rank === 1 ? <span className="rank-crown">🏆 1위</span> : `${r.rank}위`}
                  </td>
                  <td>
                    <span className="table-strat-dot" style={{ background: r.color }} />
                    <strong>{r.label}</strong>
                    {r.isSelected && (
                      <span className="selected-pill">{r.isPlayer ? '내 기록' : '내 선택'}</span>
                    )}
                  </td>
                  <td className="mono">{formatMoney(r.finalEquity, currency)}</td>
                  <td className={`mono ${r.totalReturnPct >= 0 ? 'up' : 'down'}`}>
                    {formatSignedPct(r.totalReturnPct)}
                  </td>
                  <td className={`mono ${r.cagrPct >= 0 ? 'up' : 'down'}`}>
                    {formatSignedPct(r.cagrPct)}
                  </td>
                  <td className="mono down">{r.mddPct.toFixed(1)}%</td>
                  <td className={`mono ${r.winVsDcaPct >= 0 ? 'up' : 'down'}`}>
                    {r.isDca
                      ? '기준'
                      : `${r.winVsDcaPct >= 0 ? '+' : ''}${r.winVsDcaPct.toFixed(2)}%p`}
                  </td>
                  <td className="mono">{r.tradeText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ending-footer">
          <button type="button" className="btn primary" onClick={onReplayFromStart}>
            ↺ 처음부터 다시 플레이
          </button>
          <button type="button" className="btn" onClick={onEditStrategy}>
            {playerBattle ? '🎮 다른 시나리오 도전' : '⚙ 전략 수정하기'}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
