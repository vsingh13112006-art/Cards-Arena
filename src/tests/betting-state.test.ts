import { describe, expect, it } from 'vitest';
import {
  applyBettingAction,
  applyTurnTimeout,
  BettingPlayer,
  createBettingState,
  legalBettingActions,
  PROPOSED_BETTING_RULES,
} from '../game/betting-state';
import { Card } from '../game/deck';

const high: Card[] = [
  { rank: 14, suit: '♠' },
  { rank: 12, suit: '♥' },
  { rank: 9, suit: '♦' },
];
const low: Card[] = [
  { rank: 2, suit: '♠' },
  { rank: 5, suit: '♥' },
  { rank: 8, suit: '♦' },
];

function players(count = 3): BettingPlayer[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    name: `Player ${index + 1}`,
    chips: 1_000,
    cards: index === 0 ? high : index === 1 ? low : [
      { rank: 3, suit: '♣' },
      { rank: 6, suit: '♦' },
      { rank: 10, suit: '♠' },
    ],
    mode: 'blind' as const,
    status: 'active' as const,
  }));
}

describe('configurable betting state machine', () => {
  it('starts with the proposed blind/seen defaults without mutating the shared config', () => {
    const state = createBettingState(players(), 1);
    expect(state.currentBlindStake).toBe(10);
    expect(state.rules.initialSeenStake).toBe(20);
    expect(state.rules.sideshowCost).toBeNull();
    expect(PROPOSED_BETTING_RULES.initialBlindStake).toBe(10);
  });

  it('viewing cards changes the mode but does not spend chips or pass the turn', () => {
    const state = createBettingState(players(), 1, undefined, 30);
    const next = applyBettingAction(state, 1, { type: 'view' }, 0);
    expect(next.players[0].mode).toBe('seen');
    expect(next.players[0].chips).toBe(1_000);
    expect(next.pot).toBe(30);
    expect(next.turnPlayerId).toBe(1);
    expect(next.version).toBe(1);
    expect(() => applyBettingAction(next, 1, { type: 'view' }, 1)).toThrow(/already been viewed/);
  });

  it('charges blind and seen players their respective applicable stakes', () => {
    const state = createBettingState(players(), 1, undefined, 0);
    const blindCall = applyBettingAction(state, 1, { type: 'chaal' }, 0);
    expect(blindCall.players[0].chips).toBe(990);
    expect(blindCall.pot).toBe(10);

    const seen = applyBettingAction(blindCall, 2, { type: 'view' }, 1);
    const seenCall = applyBettingAction(seen, 2, { type: 'chaal' }, 2);
    expect(seenCall.players[1].chips).toBe(980);
    expect(seenCall.pot).toBe(30);
  });

  it('rejects stale, out-of-turn and unaffordable actions without mutating state', () => {
    const state = createBettingState(players(), 1);
    expect(() => applyBettingAction(state, 1, { type: 'chaal' }, 9)).toThrow(/Stale/);
    expect(() => applyBettingAction(state, 2, { type: 'chaal' }, 0)).toThrow(/out of turn/);
    const poor = players();
    poor[0].chips = 5;
    const poorState = createBettingState(poor, 1);
    expect(() => applyBettingAction(poorState, 1, { type: 'chaal' }, 0)).toThrow(/unavailable or unaffordable/);
    expect(poorState.pot).toBe(0);
  });

  it('applies configured raise limits and charges the raising player the new stake', () => {
    const state = createBettingState(players(), 1);
    const raised = applyBettingAction(state, 1, { type: 'raise', toBlindStake: 20 }, 0);
    expect(raised.currentBlindStake).toBe(20);
    expect(raised.raiseCount).toBe(1);
    expect(raised.players[0].chips).toBe(980);
    expect(raised.pot).toBe(20);
    expect(() => applyBettingAction(raised, 2, { type: 'raise', toBlindStake: 25 }, 1)).toThrow(/Raise is outside/);
  });

  it('settles Show only when two active players remain and conserves chips', () => {
    const state = createBettingState(players(2), 1, undefined, 20);
    const totalBefore = state.players.reduce((sum, player) => sum + player.chips, 0) + state.pot;
    const settled = applyBettingAction(state, 1, { type: 'show' }, 0);
    const totalAfter = settled.players.reduce((sum, player) => sum + player.chips, 0) + settled.pot;
    expect(settled.phase).toBe('complete');
    expect(settled.version).toBe(1);
    expect(settled.players[1].status).toBe('eliminated');
    expect(settled.result?.winners).toEqual([1]);
    expect(settled.result?.reason).toBe('showdown');
    expect(totalAfter).toBe(totalBefore);
    expect(settled.pot).toBe(0);
  });

  it('settles the pot when Pack leaves one player and preserves total chips', () => {
    const state = createBettingState(players(3), 1, undefined, 25);
    const totalBefore = state.players.reduce((sum, player) => sum + player.chips, 0) + state.pot;
    const firstFold = applyBettingAction(state, 1, { type: 'pack' }, 0);
    expect(firstFold.phase).toBe('betting');
    const settled = applyBettingAction(firstFold, 2, { type: 'pack' }, 1);
    const totalAfter = settled.players.reduce((sum, player) => sum + player.chips, 0) + settled.pot;

    expect(settled.phase).toBe('complete');
    expect(settled.version).toBe(2);
    expect(settled.result).toEqual({ winners: [3], reason: 'last-player-standing', pot: 25 });
    expect(settled.players[2].chips).toBe(1_025);
    expect(settled.players[0].status).toBe('folded');
    expect(settled.players[1].status).toBe('folded');
    expect(settled.pot).toBe(0);
    expect(totalAfter).toBe(totalBefore);
  });

  it('splits an exact showdown tie without creating or destroying chips', () => {
    const tied = players(2);
    tied[1].cards = [
      { rank: 14, suit: '♣' },
      { rank: 12, suit: '♦' },
      { rank: 9, suit: '♣' },
    ];
    const state = createBettingState(tied, 1, undefined, 21);
    const totalBefore = state.players.reduce((sum, player) => sum + player.chips, 0) + state.pot;
    const settled = applyBettingAction(state, 1, { type: 'show' }, 0);
    const totalAfter = settled.players.reduce((sum, player) => sum + player.chips, 0) + settled.pot;

    expect(settled.result?.winners).toEqual([1, 2]);
    expect(settled.result?.pot).toBe(21);
    expect(settled.players.map(player => player.chips)).toEqual([1_011, 1_010]);
    expect(settled.players.every(player => player.status === 'winner')).toBe(true);
    expect(settled.pot).toBe(0);
    expect(totalAfter).toBe(totalBefore);
  });

  it('keeps Sideshow disabled until a cost is configured', () => {
    const state = createBettingState(players(), 1);
    expect(legalBettingActions(state).sideshowTargets).toEqual([]);
    expect(() => applyBettingAction(state, 1, { type: 'sideshow', targetPlayerId: 2 }, 0)).toThrow(/not eligible/);
  });

  it('makes the requester lose a configured Sideshow tie', () => {
    const tiedPlayers = players();
    tiedPlayers[1].cards = [...high.map((card, index) => ({ ...card, suit: (['♣', '♦', '♠'] as const)[index] }))];
    const rules = { ...PROPOSED_BETTING_RULES, sideshowCost: 5 };
    const state = createBettingState(tiedPlayers, 1, rules, 15);
    const next = applyBettingAction(state, 1, { type: 'sideshow', targetPlayerId: 2 }, 0);
    expect(next.players[0].status).toBe('folded');
    expect(next.players[1].status).toBe('active');
    expect(next.players[0].chips).toBe(995);
    expect(next.pot).toBe(20);
    expect(next.turnPlayerId).toBe(2);
  });

  it('automatically folds the current player on turn timeout', () => {
    const state = createBettingState(players(), 1);
    const next = applyTurnTimeout(state, 0);
    expect(next.players[0].status).toBe('folded');
    expect(next.turnPlayerId).toBe(2);
    expect(next.history[0].action).toBe('pack');
  });

  it('rejects duplicate private cards across active players', () => {
    const duplicated = players(2);
    duplicated[1].cards = [...duplicated[0].cards];
    expect(() => createBettingState(duplicated, 1)).toThrow(/Duplicate card/);
  });

  it('rejects invalid betting configuration', () => {
    expect(() => createBettingState(players(), 1, {
      ...PROPOSED_BETTING_RULES,
      initialSeenStake: 15,
    })).toThrow(/multiple/);
  });
});
