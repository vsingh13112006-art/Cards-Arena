import { CONFIG } from '../config/game-config.js';
import { compareHands } from './compare-hands.js';
import { GameState, Player } from './game-state.js';

export type Action = 'fold' | 'call' | 'raise' | 'show';
const active = (state: GameState) => state.players.filter(player => player.status === 'active');

function assertState(state: GameState): void {
  if (!state || !Array.isArray(state.players) || state.players.length < 2 || state.players.length > 8) {
    throw new Error('Invalid game state: expected 2–8 players');
  }
  if (!Number.isSafeInteger(state.pot) || state.pot < 0) throw new Error('Invalid pot');
  if (!Number.isSafeInteger(state.stake) || state.stake < 1) throw new Error('Invalid stake');
  if (!Number.isSafeInteger(state.turnCount) || state.turnCount < 0) throw new Error('Invalid turn count');
  if (!Number.isSafeInteger(state.round) || state.round < 1) throw new Error('Invalid round');

  const ids = new Set<number>();
  for (const player of state.players) {
    if (!Number.isSafeInteger(player.id) || ids.has(player.id)) throw new Error('Invalid or duplicate player ID');
    if (!Number.isSafeInteger(player.chips) || player.chips < 0) throw new Error('Invalid player chip balance');
    if (!['active', 'folded', 'out'].includes(player.status)) throw new Error('Invalid player status');
    ids.add(player.id);
  }
  if (state.result === null) {
    const current = state.players.find(player => player.id === state.turn);
    if (!current || current.status !== 'active') throw new Error('Invalid current turn');
  }
}

function currentPlayer(state: GameState): Player | undefined {
  return state.players.find(player => player.id === state.turn);
}

export function legalActions(state: GameState): Action[] {
  assertState(state);
  if (state.result) return [];
  const player = currentPlayer(state);
  if (!player) return [];

  const actions: Action[] = ['fold'];
  if (player.chips >= state.stake) actions.push('call');
  if (state.stake * 2 <= CONFIG.maxStake && player.chips >= state.stake * 2) {
    actions.push('raise');
  }
  if (active(state).length === 2 && player.chips >= state.stake) actions.push('show');
  return actions;
}

function settle(state: GameState, showdown: boolean): GameState {
  const live = active(state);
  if (live.length < 1) throw new Error('Cannot settle a round with no active players');

  const best = live.reduce((winner, candidate) =>
    compareHands(candidate.cards, winner.cards) > 0 ? candidate : winner);
  const winners = live
    .filter(player => compareHands(player.cards, best.cards) === 0)
    .map(player => player.id);
  const share = Math.floor(state.pot / winners.length);
  const remainder = state.pot % winners.length;
  const players = state.players.map(player => {
    const winnerIndex = winners.indexOf(player.id);
    if (winnerIndex < 0) return player;
    const payout = share + (winnerIndex < remainder ? 1 : 0);
    const balance = player.chips + payout;
    if (!Number.isSafeInteger(balance)) throw new Error('Settlement would exceed the safe chip balance');
    return { ...player, chips: balance };
  });

  return { ...state, players, pot: 0, result: { winners, showdown, pot: state.pot } };
}

/** Apply one action immutably. The caller must serialize state transitions on the server. */
export function applyAction(state: GameState, playerId: number, action: Action): GameState {
  assertState(state);
  if (!Number.isSafeInteger(playerId)) throw new Error('Invalid player ID');
  const player = currentPlayer(state);
  if (!player || player.id !== playerId || player.status !== 'active') {
    throw new Error('Action is out of turn');
  }
  if (!legalActions(state).includes(action)) throw new Error('Illegal action or insufficient chips');

  const requiredPayment = action === 'raise' ? state.stake * 2 : state.stake;
  const paid = action === 'fold' ? 0 : requiredPayment;
  const pot = state.pot + paid;
  if (!Number.isSafeInteger(pot)) throw new Error('Pot would exceed the safe chip limit');
  const players = state.players.map(candidate => candidate.id !== player.id
    ? candidate
    : {
        ...candidate,
        chips: candidate.chips - paid,
        status: action === 'fold' ? 'folded' as const : candidate.status,
      });
  const next: GameState = {
    ...state,
    players,
    stake: action === 'raise' ? requiredPayment : state.stake,
    pot,
    turnCount: state.turnCount + 1,
    log: `${player.name}: ${action}${paid ? ` (${paid})` : ''}`,
  };

  if (active(next).length === 1) return settle(next, false);
  if (action === 'show' || next.turnCount >= CONFIG.maxTurns) return settle(next, true);

  const currentIndex = state.players.findIndex(candidate => candidate.id === player.id);
  let nextPlayer: Player | undefined;
  for (let offset = 1; offset <= players.length; offset++) {
    const candidate = players[(currentIndex + offset) % players.length];
    if (candidate.status === 'active') {
      nextPlayer = candidate;
      break;
    }
  }
  if (!nextPlayer) throw new Error('No eligible next player');
  return { ...next, turn: nextPlayer.id };
}
