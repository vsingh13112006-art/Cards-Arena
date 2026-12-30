import { describe, expect, it } from 'vitest';
import { createPlayers, startRound } from '../game/game-state';
import { evaluate } from '../game/hand-evaluator';
import { Card } from '../game/deck';

const hand = (ranks: number[], suits: Card['suit'][]): Card[] =>
  ranks.map((rank, index) => ({ rank, suit: suits[index] }));

describe('game lifecycle boundaries', () => {
  it('rejects a round when fewer than two players can afford the boot', () => {
    const players = createPlayers(3).map((player, index) => ({
      ...player,
      chips: index === 0 ? 50 : 49,
    }));
    expect(() => startRound(players)).toThrow(/at least 2 players/i);
  });

  it('allows a round when exactly two players can afford the boot', () => {
    const players = createPlayers(3).map((player, index) => ({
      ...player,
      chips: index < 2 ? 50 : 49,
    }));
    const state = startRound(players);
    expect(state.players.filter(player => player.status === 'active')).toHaveLength(2);
    expect(state.pot).toBe(100);
    expect(state.players[2].status).toBe('out');
  });
});

describe('sequence edge cases', () => {
  it('treats Q-K-A as the highest sequence', () => {
    const qka = evaluate(hand([12, 13, 14], ['♠', '♥', '♦']));
    const jqa = evaluate(hand([11, 12, 13], ['♣', '♠', '♥']));
    expect(qka.name).toBe('Sequence');
    expect(qka.vector[1]).toBe(14);
    expect(qka.vector[1]).toBeGreaterThan(jqa.vector[1]);
  });

  it('does not treat K-A-2 as a sequence', () => {
    const result = evaluate(hand([13, 14, 2], ['♠', '♥', '♦']));
    expect(result.name).toBe('High Card');
  });

  it('treats A-2-3 as the lowest sequence', () => {
    const result = evaluate(hand([14, 2, 3], ['♠', '♥', '♦']));
    expect(result.name).toBe('Sequence');
    expect(result.vector[1]).toBe(3);
  });
});
