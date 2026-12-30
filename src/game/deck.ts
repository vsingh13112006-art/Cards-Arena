export type Suit = '♠' | '♥' | '♦' | '♣';
export interface Card { rank: number; suit: Suit } // 11=J 12=Q 13=K 14=A

export const createDeck = (): Card[] =>
  (['♠', '♥', '♦', '♣'] as Suit[]).flatMap(suit =>
    Array.from({ length: 13 }, (_, i) => ({ rank: i + 2, suit })));

/** Unbiased integer in [0, max): rejects the uneven tail of the 32-bit range. */
export function randomInt(max: number): number {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
