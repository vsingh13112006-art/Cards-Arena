import { assertCard, Card, cardKey } from './deck.js';

const NAMES = ['High Card', 'Pair', 'Flush', 'Sequence', 'Pure Sequence', 'Trail'] as const;
export interface HandValue { category: number; name: string; vector: number[] }

/** Pure, deterministic three-card evaluator. Suits never break ties. */
export function evaluate(cards: Card[]): HandValue {
  if (!Array.isArray(cards) || cards.length !== 3) throw new Error('A hand has exactly 3 cards');
  cards.forEach(assertCard);
  if (new Set(cards.map(cardKey)).size !== 3) throw new Error('A hand cannot contain duplicate cards');

  const ranks = cards.map(card => card.rank).sort((a, b) => b - a);
  const flush = cards.every(card => card.suit === cards[0].suit);
  const lowAceSequence = ranks[0] === 14 && ranks[1] === 3 && ranks[2] === 2;
  const sequence = lowAceSequence
    || (ranks[0] - ranks[1] === 1 && ranks[1] - ranks[2] === 1);
  const make = (category: number, ...tieBreakers: number[]): HandValue => ({
    category,
    name: NAMES[category],
    vector: [category, ...tieBreakers],
  });

  if (ranks[0] === ranks[2]) return make(5, ranks[0]);
  if (sequence) return make(flush ? 4 : 3, lowAceSequence ? 3 : ranks[0]);
  if (flush) return make(2, ...ranks);
  if (ranks[0] === ranks[1]) return make(1, ranks[0], ranks[2]);
  if (ranks[1] === ranks[2]) return make(1, ranks[1], ranks[0]);
  return make(0, ...ranks);
}
