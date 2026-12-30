import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { applyBettingAction, createBettingState, legalBettingActions, PROPOSED_BETTING_RULES, type BettingAction, type BettingState } from "../../src/game/betting-state.js";
import { deal } from "../../src/game/deal.js";

const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("view") }).strict(),
  z.object({ type: z.literal("pack") }).strict(),
  z.object({ type: z.literal("chaal") }).strict(),
  z.object({ type: z.literal("raise"), toBlindStake: z.number().int().safe().positive() }).strict(),
  z.object({ type: z.literal("show") }).strict(),
  z.object({ type: z.literal("sideshow"), targetPlayerId: z.number().int().safe().nonnegative() }).strict(),
]);

export class GameSessionError extends Error {
  constructor(public readonly code: string) { super(code); this.name = "GameSessionError"; }
}

export interface PlayerGameView {
  roomCode: string;
  phase: BettingState["phase"];
  version: number;
  pot: number;
  currentBlindStake: number;
  turnPlayerId: number;
  raiseCount: number;
  players: Array<{
    id: number;
    name: string;
    chips: number;
    mode: "blind" | "seen";
    status: string;
    cards: BettingState["players"][number]["cards"] | null;
    isYou: boolean;
  }>;
  legalActions: ReturnType<typeof legalBettingActions> | null;
  result: BettingState["result"];
  history: BettingState["history"];
}

type SessionRow = { room_code: string; state: BettingState; version: number };
type MemberRow = { user_id: string; seat: number };

export function projectGameState(roomCode: string, state: BettingState, userId: string, members: MemberRow[]): PlayerGameView {
  const own = members.find((member) => member.user_id === userId);
  if (!own) throw new GameSessionError("NOT_ROOM_MEMBER");
  const player = state.players.find((candidate) => candidate.id === own.seat);
  if (!player) throw new GameSessionError("PLAYER_NOT_IN_GAME");
  const revealAll = state.phase === "complete";
  return {
    roomCode,
    phase: state.phase,
    version: state.version,
    pot: state.pot,
    currentBlindStake: state.currentBlindStake,
    turnPlayerId: state.turnPlayerId,
    raiseCount: state.raiseCount,
    players: state.players.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      chips: candidate.chips,
      mode: candidate.mode,
      status: candidate.status,
      cards: revealAll || candidate.id === own.seat ? candidate.cards : null,
      isYou: candidate.id === own.seat,
    })),
    legalActions: state.phase === "betting" && state.turnPlayerId === own.seat
      ? legalBettingActions(state)
      : null,
    result: state.result,
    history: state.history,
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + stableJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value) ?? 'null';
}
export class GameSessionRepository {
  constructor(private readonly pool: Pool, private readonly startingChips = 5_000) {}

  async start(roomCode: string, userId: string): Promise<PlayerGameView> {
    return this.transaction(async (client) => {
      const room = await client.query<{ host_user_id: string; status: string }>(
        "SELECT host_user_id, status FROM game_rooms WHERE code = $1 FOR UPDATE", [roomCode],
      );
      if (!room.rows[0]) throw new GameSessionError("ROOM_NOT_FOUND");
      if (room.rows[0].host_user_id !== userId) throw new GameSessionError("HOST_ONLY");
      if (room.rows[0].status !== "lobby") throw new GameSessionError("ROOM_NOT_STARTABLE");
      const members = await this.members(client, roomCode);
      if (members.length < 2 || members.length > 8) throw new GameSessionError("INVALID_PLAYER_COUNT");

      const hands = deal(members.length);
      const players = members.map((member, index) => ({
        id: member.seat,
        name: `Player ${member.seat + 1}`,
        chips: this.startingChips,
        cards: hands[index],
        mode: "blind" as const,
        status: "active" as const,
      }));
      const state = createBettingState(players, members[0].seat, { ...PROPOSED_BETTING_RULES });
      await client.query(
        "INSERT INTO game_sessions (room_code, phase, version, state) VALUES ($1, 'betting', $2, $3::jsonb)",
        [roomCode, state.version, JSON.stringify(state)],
      );
      await client.query(
        "UPDATE game_rooms SET status = 'in_progress', version = version + 1, updated_at = now() WHERE code = $1",
        [roomCode],
      );
      return projectGameState(roomCode, state, userId, members);
    });
  }

  async get(roomCode: string, userId: string): Promise<PlayerGameView> {
    return this.transaction(async (client) => {
      // Room membership changes lock the parent room row. A shared lock keeps
      // authorization and the private projection in one consistent snapshot.
      const room = await client.query<{ code: string }>(
        "SELECT code FROM game_rooms WHERE code = $1 FOR SHARE", [roomCode],
      );
      if (!room.rows[0]) throw new GameSessionError("ROOM_NOT_FOUND");
      const members = await this.members(client, roomCode);
      if (!members.some((member) => member.user_id === userId)) {
        throw new GameSessionError("NOT_ROOM_MEMBER");
      }
      const result = await client.query<SessionRow>(
        "SELECT room_code, state, version FROM game_sessions WHERE room_code = $1", [roomCode],
      );
      if (!result.rows[0]) throw new GameSessionError("GAME_NOT_STARTED");
      return projectGameState(roomCode, result.rows[0].state, userId, members);
    });
  }

  async act(roomCode: string, userId: string, expectedVersion: number, idempotencyKey: string, rawAction: unknown): Promise<PlayerGameView> {
    const parsed = actionSchema.safeParse(rawAction);
    if (!parsed.success) throw new GameSessionError("INVALID_ACTION");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new GameSessionError("INVALID_VERSION");
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) {
      throw new GameSessionError("INVALID_IDEMPOTENCY_KEY");
    }
    const action = parsed.data as BettingAction;

    return this.transaction(async (client) => {
      // Use the same parent-first lock order as room start/leave. This makes
      // membership authorization and the game mutation mutually exclusive
      // with room lifecycle changes.
      const room = await client.query<{ status: string }>(
        "SELECT status FROM game_rooms WHERE code = $1 FOR UPDATE", [roomCode],
      );
      if (!room.rows[0]) throw new GameSessionError("ROOM_NOT_FOUND");
      const members = await this.members(client, roomCode);
      const member = members.find((candidate) => candidate.user_id === userId);
      if (!member) throw new GameSessionError("NOT_ROOM_MEMBER");
      const existing = await client.query<{ action: BettingAction; projection: PlayerGameView }>(
        "SELECT action, projection FROM game_action_receipts WHERE room_code = $1 AND user_id = $2 AND idempotency_key = $3",
        [roomCode, userId, idempotencyKey],
      );
      if (existing.rows[0]) {
        if (stableJson(existing.rows[0].action) !== stableJson(action)) {
          throw new GameSessionError("IDEMPOTENCY_KEY_REUSED");
        }
        return existing.rows[0].projection;
      }

      // Allow a retry of the final committed action after the room is marked finished.
      if (room.rows[0].status !== "in_progress") throw new GameSessionError("GAME_NOT_STARTED");

      const locked = await client.query<SessionRow>(
        "SELECT room_code, state, version FROM game_sessions WHERE room_code = $1 FOR UPDATE", [roomCode],
      );
      if (!locked.rows[0]) throw new GameSessionError("GAME_NOT_STARTED");
      const retry = await client.query<{ action: BettingAction; projection: PlayerGameView }>(
        "SELECT action, projection FROM game_action_receipts WHERE room_code = $1 AND user_id = $2 AND idempotency_key = $3",
        [roomCode, userId, idempotencyKey],
      );
      if (retry.rows[0]) {
        if (stableJson(retry.rows[0].action) !== stableJson(action)) throw new GameSessionError("IDEMPOTENCY_KEY_REUSED");
        return retry.rows[0].projection;
      }
      if (locked.rows[0].version !== expectedVersion) throw new GameSessionError("STALE_GAME_VERSION");

      let next: BettingState;
      try {
        next = applyBettingAction(locked.rows[0].state, member.seat, action, expectedVersion);
      } catch (error) {
        throw new GameSessionError(error instanceof Error && /Stale/.test(error.message)
          ? "STALE_GAME_VERSION" : "ILLEGAL_ACTION");
      }
      await client.query(
        "UPDATE game_sessions SET phase = $2, version = $3, state = $4::jsonb, updated_at = now() WHERE room_code = $1",
        [roomCode, next.phase, next.version, JSON.stringify(next)],
      );
      if (next.phase === "complete") {
        await client.query(
          "UPDATE game_rooms SET status = 'finished', version = version + 1, updated_at = now() WHERE code = $1",
          [roomCode],
        );
      }
      const projection = projectGameState(roomCode, next, userId, members);
      await client.query(
        "INSERT INTO game_action_receipts (room_code, user_id, idempotency_key, action, projection) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)",
        [roomCode, userId, idempotencyKey, JSON.stringify(action), JSON.stringify(projection)],
      );
      return projection;
    });
  }

  private async members(client: Pool | PoolClient, roomCode: string): Promise<MemberRow[]> {
    const result = await client.query<MemberRow>(
      "SELECT user_id, seat FROM room_members WHERE room_code = $1 ORDER BY seat", [roomCode],
    );
    return result.rows;
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original failure */ }
      throw error;
    } finally {
      client.release();
    }
  }
}
