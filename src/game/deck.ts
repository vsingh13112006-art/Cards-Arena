export type Suit = '♠' | '♥' | '♦' | '♣';
export interface Card { rank: number; suit: Suit } // 11=J 12=Q 13=K 14=A

const SUITS: readonly Suit[] = ['♠', '♥', '♦', '♣'];

export function isCard(value: unknown): value is Card {
  if (!value || typeof value !== 'object') return false;
  const card = value as Record<string, unknown>;
  return Number.isInteger(card.rank) && Number(card.rank) >= 2 && Number(card.rank) <= 14
    && SUITS.includes(card.suit as Suit);
}

export function assertCard(value: unknown): asserts value is Card {
  if (!isCard(value)) throw new Error('Invalid card: rank must be 2–14 and suit must be a standard suit');
}

export function cardKey(card: Card): string {
  return `${card.rank}:${card.suit}`;
}

export const createDeck = (): Card[] =>
  SUITS.flatMap(suit => Array.from({ length: 13 }, (_, i) => ({ rank: i + 2, suit })));

/** Uniform integer in [0, max), using rejection sampling to avoid modulo bias. */
export function randomInt(max: number): number {
  if (!Number.isSafeInteger(max) || max < 1 || max > 2 ** 32) {
    throw new Error('max must be an integer between 1 and 2^32');
  }
  const range = 2 ** 32;
  const limit = Math.floor(range / max) * max;
  const buf = new Uint32Array(1);
  do {
    globalThis.crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % max;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
