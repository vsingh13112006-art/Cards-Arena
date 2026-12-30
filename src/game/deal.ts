import { Card, createDeck, shuffle } from './deck';

export function deal(players: number, deck: Card[] = shuffle(createDeck())): Card[][] {
  if (!Number.isInteger(players) || players < 2 || players > 8) throw new Error('Need 2–8 players');
  return Array.from({ length: players }, (_, p) => [0, 1, 2].map(r => deck[r * players + p]));
}
