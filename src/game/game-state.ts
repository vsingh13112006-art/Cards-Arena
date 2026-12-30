import { CONFIG } from '../config/game-config.js';
import { Card } from './deck.js';
import { deal } from './deal.js';

export interface Player {
  id: number;
  name: string;
  chips: number;
  cards: Card[];
  status: 'active' | 'folded' | 'out';
}
export interface GameState {
  players: Player[];
  pot: number;
  stake: number;
  /** Player ID, not an array index. */
  turn: number;
  turnCount: number;
  round: number;
  result: null | { winners: number[]; showdown: boolean; pot: number };
  log: string;
}

export const createPlayers = (count: number): Player[] => {
  if (!Number.isInteger(count) || count < 2 || count > 8) {
    throw new Error('A table must have 2–8 players');
  }
  return Array.from({ length: count }, (_, id) => ({
    id,
    name: id ? `Bot ${id}` : 'You',
    chips: CONFIG.startingChips,
    cards: [],
    status: 'active' as const,
  }));
};

/** Players who cannot pay the boot sit out. Input is validated before any state is created. */
export function startRound(players: Player[], round = 1): GameState {
  if (!Array.isArray(players) || players.length < 2 || players.length > 8) {
    throw new Error('A round needs 2–8 seated players');
  }
  if (!Number.isSafeInteger(round) || round < 1) throw new Error('Round must be a positive integer');

  const ids = new Set<number>();
  for (const player of players) {
    if (!player || !Number.isSafeInteger(player.id) || ids.has(player.id)) {
      throw new Error('Player IDs must be unique safe integers');
    }
    if (typeof player.name !== 'string' || player.name.trim().length === 0) {
      throw new Error('Every player needs a name');
    }
    if (!Number.isSafeInteger(player.chips) || player.chips < 0) {
      throw new Error('Player chips must be a non-negative safe integer');
    }
    ids.add(player.id);
  }

  const seated = players.filter(player => player.chips >= CONFIG.boot);
  if (seated.length < 2) throw new Error('A round needs at least 2 players who can afford the boot');
  const hands = deal(seated.length);
  const next = players.map(player => {
    const index = seated.findIndex(seatedPlayer => seatedPlayer.id === player.id);
    return index < 0
      ? { ...player, cards: [], status: 'out' as const }
      : { ...player, cards: hands[index], chips: player.chips - CONFIG.boot, status: 'active' as const };
  });

  return {
    players: next,
    pot: CONFIG.boot * seated.length,
    stake: CONFIG.boot,
    round,
    turnCount: 0,
    turn: seated[(round - 1) % seated.length].id,
    result: null,
    log: 'Cards dealt.',
  };
}
