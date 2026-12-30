import { Card } from './deck';

const NAMES = ['High Card', 'Pair', 'Flush', 'Sequence', 'Pure Sequence', 'Trail'];
export interface HandValue { category: number; name: string; vector: number[] }

export function evaluate(cards: Card[]): HandValue {
  if (cards.length !== 3) throw new Error('A hand has exactly 3 cards');
  const r = cards.map(c => c.rank).sort((a, b) => b - a);
  const flush = cards.every(c => c.suit === cards[0].suit);
  const low = r.join() === '14,3,2'; // A-2-3, the lowest sequence
  const seq = low || (r[0] - r[1] === 1 && r[1] - r[2] === 1);
  const make = (category: number, ...v: number[]) => ({ category, name: NAMES[category], vector: [category, ...v] });

  if (r[0] === r[2]) return make(5, r[0]);
  if (seq) return make(flush ? 4 : 3, low ? 3 : r[0]);
  if (flush) return make(2, ...r);
  if (r[0] === r[1]) return make(1, r[0], r[2]);
  if (r[1] === r[2]) return make(1, r[1], r[0]);
  return make(0, ...r);
}
