import { describe, expect, it } from 'vitest';
import { applyAction } from '../game/actions';
import { compareHands } from '../game/compare-hands';
import { deal } from '../game/deal';
import { Card, createDeck, shuffle, Suit } from '../game/deck';
import { createPlayers, startRound } from '../game/game-state';
import { evaluate } from '../game/hand-evaluator';

const SUIT: Record<string, Suit> = { s: '♠', h: '♥', d: '♦', c: '♣' };
const h = (t: string): Card[] => t.split(' ').map(c => ({ rank: '23456789TJQKA'.indexOf(c[0]) + 2, suit: SUIT[c[1]] }));
const unique = (cards: Card[]) => new Set(cards.map(c => c.rank + c.suit)).size;

describe('deck and deal', () => {
  it('has 52 unique cards after shuffling', () => expect(unique(shuffle(createDeck()))).toBe(52));
  it.each([2, 8])('deals 3 unique cards to %i players', n => expect(unique(deal(n).flat())).toBe(n * 3));
  it('rejects 1 or 9 players', () => {
    expect(() => deal(1)).toThrow();
    expect(() => deal(9)).toThrow();
  });
});

describe('hands', () => {
  it.each([
    ['7s 7h 7d', 'Trail'], ['4s 5s 6s', 'Pure Sequence'], ['4s 5h 6s', 'Sequence'], ['2s 7s Ks', 'Flush'],
    ['9s 9h 2d', 'Pair'], ['As 9h 4d', 'High Card'], ['Ks As 2s', 'Flush'], ['Kh Ad 2s', 'High Card'],
  ])('%s is %s', (cards, name) => expect(evaluate(h(cards)).name).toBe(name));

  it.each([
    // category order
    ['2s 2h 2d', 'As Ks Qs'], ['4s 5s 6s', 'Ah Kd Qs'], ['2s 3h 4d', 'As Ks Js'], ['2s 3s 5s', 'As Ah Kd'], ['2s 2h 3d', 'As Kh Jd'],
    // tie-breakers and Ace edges
    ['As Ah Ad', 'Ks Kh Kd'], ['As Ks Qs', 'Kh Qh Jh'], ['As Kh Qs', 'Kh Qd Jh'], ['2s 3h 4d', 'As 2h 3d'], ['2s 3s 4s', 'Ah 2h 3h'],
    ['As 9s 4s', 'Ah 9h 3h'], ['9s 9h 2d', '8s 8h Ad'], ['9s 9h Ad', '9d 9c Kd'], ['As 9h 4d', 'Ac 8h 7d'],
  ])('%s beats %s', (a, b) => {
    expect(compareHands(h(a), h(b))).toBeGreaterThan(0);
    expect(compareHands(h(b), h(a))).toBeLessThan(0);
  });
  it('ties regardless of suit', () => expect(compareHands(h('As 9h 4d'), h('Ah 9d 4c'))).toBe(0));
});

describe('actions', () => {
  it('rejects out-of-turn and early show', () => {
    const s = startRound(createPlayers(3));
    expect(() => applyAction(s, 1, 'call')).toThrow();
    expect(() => applyAction(s, 0, 'show')).toThrow();
  });
  it('splits a tied pot and conserves chips', () => {
    const s = startRound(createPlayers(2));
    s.players[0].cards = h('As 9h 4d'); s.players[1].cards = h('Ah 9d 4c');
    const end = applyAction(s, 0, 'show');
    expect(end.result?.winners).toEqual([0, 1]);
    expect(end.players.map(p => p.chips)).toEqual([4975, 5025]); // player 0 paid 50 to show;
  });
});
