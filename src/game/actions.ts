import { CONFIG } from '../config/game-config';
import { compareHands } from './compare-hands';
import { GameState, Player } from './game-state';

export type Action = 'fold' | 'call' | 'raise' | 'show';
const active = (state: GameState) => state.players.filter(player => player.status === 'active');

function currentPlayer(state: GameState): Player | undefined {
  return state.players.find(player => player.id === state.turn);
}

export function legalActions(state: GameState): Action[] {
  if (state.result) return [];
  const player = currentPlayer(state);
  if (!player || player.status !== 'active') return [];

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
    return winnerIndex < 0
      ? player
      : { ...player, chips: player.chips + share + (winnerIndex < remainder ? 1 : 0) };
  });

  return { ...state, players, pot: 0, result: { winners, showdown, pot: state.pot } };
}

/** Apply one action immutably. The caller must persist/serialize state transitions on the server. */
export function applyAction(state: GameState, playerId: number, action: Action): GameState {
  if (!Number.isSafeInteger(playerId)) throw new Error('Invalid player ID');
  const player = currentPlayer(state);
  if (!player || player.id !== playerId || player.status !== 'active') {
    throw new Error('Action is out of turn');
  }
  if (!legalActions(state).includes(action)) throw new Error('Illegal action or insufficient chips');

  const requiredPayment = action === 'raise' ? state.stake * 2 : state.stake;
  const paid = action === 'fold' ? 0 : requiredPayment;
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
    pot: state.pot + paid,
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
