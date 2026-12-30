import { CONFIG } from '../config/game-config';
import { Card } from './deck';
import { deal } from './deal';

export interface Player { id: number; name: string; chips: number; cards: Card[]; status: 'active' | 'folded' | 'out' }
export interface GameState {
  players: Player[]; pot: number; stake: number; turn: number; turnCount: number; round: number;
  result: null | { winners: number[]; showdown: boolean; pot: number }; log: string;
}

export const createPlayers = (count: number): Player[] =>
  Array.from({ length: count }, (_, id) => ({
    id, name: id ? `Bot ${id}` : 'You', chips: CONFIG.startingChips, cards: [], status: 'active' as const,
  }));

/** Players who cannot pay the boot sit out. */
export function startRound(players: Player[], round = 1): GameState {
  const seated = players.filter(p => p.chips >= CONFIG.boot);
  if (seated.length < 2) throw new Error('A round needs at least 2 players who can afford the boot');
  const hands = deal(seated.length);
  const next = players.map(p => {
    const i = seated.indexOf(p);
    return i < 0 ? { ...p, cards: [], status: 'out' as const }
      : { ...p, cards: hands[i], chips: p.chips - CONFIG.boot, status: 'active' as const };
  });
  return {
    players: next, pot: CONFIG.boot * seated.length, stake: CONFIG.boot, round, turnCount: 0,
    turn: seated[(round - 1) % seated.length].id, result: null, log: 'Cards dealt.',
  };
}
