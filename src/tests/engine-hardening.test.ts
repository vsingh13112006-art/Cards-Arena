import { describe, expect, it } from 'vitest';
import { applyAction, legalActions } from '../game/actions';
import { deal } from '../game/deal';
import { Card, createDeck, randomInt } from '../game/deck';
import { createPlayers, startRound } from '../game/game-state';
import { evaluate } from '../game/hand-evaluator';

const hand: Card[] = [
  { rank: 14, suit: '♠' },
  { rank: 9, suit: '♥' },
  { rank: 4, suit: '♦' },
];

describe('engine input validation', () => {
  it('rejects invalid player counts', () => {
    expect(() => createPlayers(1)).toThrow(/2–8/);
    expect(() => createPlayers(9)).toThrow(/2–8/);
    expect(() => createPlayers(2.5)).toThrow(/2–8/);
  });

  it('rejects duplicate player IDs and invalid chip balances', () => {
    const duplicate = createPlayers(2);
    duplicate[1].id = duplicate[0].id;
    expect(() => startRound(duplicate)).toThrow(/unique/);

    const negative = createPlayers(2);
    negative[0].chips = -1;
    expect(() => startRound(negative)).toThrow(/non-negative/);
  });

  it('rejects malformed or duplicate cards in a supplied deck', () => {
    const shortDeck = createDeck().slice(0, 5);
    expect(() => deal(2, shortDeck)).toThrow(/at least 3 valid cards/);

    const duplicateDeck = createDeck();
    duplicateDeck[1] = duplicateDeck[0];
    expect(() => deal(2, duplicateDeck)).toThrow(/duplicate cards/);
  });

  it('rejects malformed and duplicate cards in a hand', () => {
    expect(() => evaluate([hand[0], hand[0], hand[2]])).toThrow(/duplicate cards/);
    expect(() => evaluate([
      hand[0],
      { rank: 15, suit: '♣' as Card['suit'] },
      hand[2],
    ])).toThrow(/Invalid card/);
  });

  it('validates secure random integer bounds', () => {
    expect(() => randomInt(0)).toThrow();
    expect(() => randomInt(-2)).toThrow();
    expect(() => randomInt(1.5)).toThrow();
    expect(() => randomInt(2 ** 32 + 1)).toThrow();
    expect(randomInt(1)).toBe(0);
  });
});

describe('action and chip invariants', () => {
  it('uses player IDs rather than assuming IDs are array indexes', () => {
    const players = createPlayers(2).map((player, index) => ({
      ...player,
      id: index === 0 ? 10 : 20,
    }));
    const state = startRound(players);
    expect(state.turn).toBe(10);
    const next = applyAction(state, 10, 'call');
    expect(next.turn).toBe(20);
  });

  it('does not allow a short stack to make a partial call', () => {
    const state = startRound(createPlayers(2));
    const current = state.players.find(player => player.id === state.turn)!;
    current.chips = state.stake - 1;

    expect(legalActions(state)).toEqual(['fold']);
    expect(() => applyAction(state, state.turn, 'call')).toThrow(/insufficient chips/);
    expect(current.chips).toBe(state.stake - 1);
    expect(state.pot).toBe(state.stake * 2);
  });

  it('never allows an out-of-turn action to mutate the original state', () => {
    const state = startRound(createPlayers(3));
    const before = structuredClone(state);
    const otherPlayer = state.players.find(player => player.id !== state.turn)!;
    expect(() => applyAction(state, otherPlayer.id, 'call')).toThrow(/out of turn/);
    expect(state).toEqual(before);
  });

  it('conserves chips through a call and showdown', () => {
    const state = startRound(createPlayers(2));
    const totalBefore = state.players.reduce((sum, player) => sum + player.chips, 0) + state.pot;
    const afterCall = applyAction(state, state.turn, 'call');
    const afterShow = applyAction(afterCall, afterCall.turn, 'show');
    const totalAfter = afterShow.players.reduce((sum, player) => sum + player.chips, 0) + afterShow.pot;
    expect(afterShow.pot).toBe(0);
    expect(totalAfter).toBe(totalBefore);
    expect(afterShow.players.every(player => player.chips >= 0)).toBe(true);
  });

  it('does not offer actions after settlement', () => {
    const state = startRound(createPlayers(2));
    const settled = applyAction(state, state.turn, 'show');
    expect(settled.result).not.toBeNull();
    expect(legalActions(settled)).toEqual([]);
  });
});
