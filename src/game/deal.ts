import { Card, cardKey, createDeck, isCard, shuffle } from './deck.js';

export function deal(players: number, deck: Card[] = shuffle(createDeck())): Card[][] {
  if (!Number.isInteger(players) || players < 2 || players > 8) {
    throw new Error('Need 2–8 players');
  }
  if (!Array.isArray(deck) || deck.length < players * 3 || deck.some(card => !isCard(card))) {
    throw new Error('Deck must contain at least 3 valid cards per player');
  }
  const keys = deck.map(cardKey);
  if (new Set(keys).size !== keys.length) throw new Error('Deck contains duplicate cards');

  return Array.from({ length: players }, (_, playerIndex) =>
    Array.from({ length: 3 }, (_, roundIndex) => deck[roundIndex * players + playerIndex]));
}
