import { Card } from '../game/deck';

const LABEL: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

export function CardView({ card }: { card?: Card }) {
  if (!card) return <span className="card back" aria-label="Hidden card" />;
  const red = card.suit === '♥' || card.suit === '♦';
  return <span className={`card${red ? ' red' : ''}`}><b>{LABEL[card.rank] ?? card.rank}</b>{card.suit}</span>;
}
