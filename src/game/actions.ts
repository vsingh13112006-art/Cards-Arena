import { CONFIG } from '../config/game-config';
import { compareHands } from './compare-hands';
import { GameState } from './game-state';

export type Action = 'fold' | 'call' | 'raise' | 'show';
const active = (s: GameState) => s.players.filter(p => p.status === 'active');

export function legalActions(s: GameState): Action[] {
  if (s.result) return [];
  const out: Action[] = ['fold', 'call'];
  if (s.stake * 2 <= CONFIG.maxStake && s.players[s.turn].chips >= s.stake * 2) out.push('raise');
  if (active(s).length === 2) out.push('show');
  return out;
}

function settle(s: GameState, showdown: boolean): GameState {
  const live = active(s);
  const best = live.reduce((a, b) => (compareHands(b.cards, a.cards) > 0 ? b : a));
  const winners = live.filter(p => compareHands(p.cards, best.cards) === 0).map(p => p.id);
  const share = Math.floor(s.pot / winners.length), extra = s.pot % winners.length;
  const players = s.players.map(p => {
    const i = winners.indexOf(p.id);
    return i < 0 ? p : { ...p, chips: p.chips + share + (i < extra ? 1 : 0) };
  });
  return { ...s, players, pot: 0, result: { winners, showdown, pot: s.pot } };
}

export function applyAction(s: GameState, playerId: number, action: Action): GameState {
  const p = s.players[s.turn];
  if (p.id !== playerId || !legalActions(s).includes(action)) throw new Error('Illegal action');
  const stake = action === 'raise' ? s.stake * 2 : s.stake;
  // Demo simplification: a short stack pays what it has (no side pots).
  const paid = action === 'fold' ? 0 : Math.min(stake, p.chips);
  const players = s.players.map(q => q.id !== p.id ? q
    : { ...q, chips: q.chips - paid, status: action === 'fold' ? 'folded' as const : q.status });
  const next: GameState = {
    ...s, players, stake, pot: s.pot + paid, turnCount: s.turnCount + 1,
    log: `${p.name}: ${action}${paid ? ` (${paid})` : ''}`,
  };
  if (active(next).length === 1) return settle(next, false);
  if (action === 'show' || next.turnCount >= CONFIG.maxTurns) return settle(next, true);
  let turn = s.turn;
  do turn = (turn + 1) % players.length; while (players[turn].status !== 'active');
  return { ...next, turn };
}
