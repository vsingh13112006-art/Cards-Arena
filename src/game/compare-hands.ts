import { Card } from './deck.js';
import { evaluate } from './hand-evaluator.js';

/** Positive: a wins. Negative: b wins. 0: tie. Suits never count. */
export function compareHands(a: Card[], b: Card[]): number {
  const x = evaluate(a).vector, y = evaluate(b).vector;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
