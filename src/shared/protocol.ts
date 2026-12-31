import type { Card } from "../game/deck.js";
import type { BettingState, LegalBettingActions } from "../game/betting-state.js";

export interface PublicRoom {
  code: string;
  hostUserId: string;
  createdAt: number;
  maxPlayers: number;
  players: Array<{ userId: string; seat: number }>;
}

export interface RoomPresence {
  roomCode: string;
  onlineUserIds: string[];
}

export interface PlayerGameView {
  roomCode: string;
  phase: BettingState["phase"];
  version: number;
  pot: number;
  currentBlindStake: number;
  turnPlayerId: number;
  raiseCount: number;
  turnDeadlineAt: number | null;
  players: Array<{
    id: number;
    name: string;
    chips: number;
    mode: "blind" | "seen";
    status: "active" | "folded" | "winner" | "eliminated";
    cards: Card[] | null;
    isYou: boolean;
  }>;
  legalActions: LegalBettingActions | null;
  result: BettingState["result"];
  history: BettingState["history"];
}

export type ServerAck<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface GameActionRequest {
  code: string;
  expectedVersion: number;
  idempotencyKey: string;
  action: import("../game/betting-state.js").BettingAction;
}
