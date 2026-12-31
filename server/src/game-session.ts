import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { applyBettingAction, applyTurnTimeout, createBettingState, legalBettingActions, PROPOSED_BETTING_RULES, type BettingAction, type BettingState } from "../../src/game/betting-state.js";
import { deal } from "../../src/game/deal.js";
import type { PlayerGameView } from "../../src/shared/protocol.js";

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

export type { PlayerGameView } from "../../src/shared/protocol.js";

type SessionRow = { room_code: string; state: BettingState; version: number; turn_deadline_at: Date | null };
type MemberRow = { user_id: string; seat: number };

export function projectGameState(roomCode: string, state: BettingState, userId: string, members: MemberRow[], turnDeadlineAt: Date | null = null): PlayerGameView {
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
    turnDeadlineAt: turnDeadlineAt?.getTime() ?? null,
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
      const room = await client.query<{ host_user_id: string; status: string; max_players: number }>(
        "SELECT host_user_id, status, max_players FROM game_rooms WHERE code = $1 FOR UPDATE", [roomCode],
      );
      if (!room.rows[0]) throw new GameSessionError("ROOM_NOT_FOUND");
      if (room.rows[0].host_user_id !== userId) throw new GameSessionError("HOST_ONLY");
      if (room.rows[0].status !== "lobby") throw new GameSessionError("ROOM_NOT_STARTABLE");
      const members = await this.members(client, roomCode);
      if (members.length < 2 || members.length > room.rows[0].max_players) {
        throw new GameSessionError("INVALID_PLAYER_COUNT");
      }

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
      const turnDeadlineAt = new Date(Date.now() + state.rules.turnTimeoutSeconds * 1_000);
      await client.query(
        "INSERT INTO game_sessions (room_code, phase, version, state, turn_deadline_at) VALUES ($1, 'betting', $2, $3::jsonb, $4)",
        [roomCode, state.version, JSON.stringify(state), turnDeadlineAt],
      );
      await client.query(
        "UPDATE game_rooms SET status = 'in_progress', version = version + 1, updated_at = now() WHERE code = $1",
        [roomCode],
      );
      return projectGameState(roomCode, state, userId, members, turnDeadlineAt);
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
        "SELECT room_code, state, version, turn_deadline_at FROM game_sessions WHERE room_code = $1", [roomCode],
      );
      if (!result.rows[0]) throw new GameSessionError("GAME_NOT_STARTED");
      return projectGameState(roomCode, result.rows[0].state, userId, members, result.rows[0].turn_deadline_at);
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
        "SELECT room_code, state, version, turn_deadline_at FROM game_sessions WHERE room_code = $1 FOR UPDATE", [roomCode],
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

      // A late action cannot beat an expired turn merely because the poller
      // has not run yet. The transaction lock decides the action/timeout race.
      if (locked.rows[0].turn_deadline_at && locked.rows[0].turn_deadline_at.getTime() <= Date.now()) {
        const timedOut = applyTurnTimeout(locked.rows[0].state, locked.rows[0].version);
        const deadline = timedOut.phase === "betting"
          ? new Date(Date.now() + timedOut.rules.turnTimeoutSeconds * 1_000)
          : null;
        await client.query(
          "UPDATE game_sessions SET phase = $2, version = $3, state = $4::jsonb, turn_deadline_at = $5, updated_at = now() WHERE room_code = $1",
          [roomCode, timedOut.phase, timedOut.version, JSON.stringify(timedOut), deadline],
        );
        if (timedOut.phase === "complete") {
          await client.query("UPDATE game_rooms SET status = 'finished', version = version + 1, updated_at = now() WHERE code = $1", [roomCode]);
        }
        return projectGameState(roomCode, timedOut, userId, members, deadline);
      }

      let next: BettingState;
      try {
        next = applyBettingAction(locked.rows[0].state, member.seat, action, expectedVersion);
      } catch (error) {
        throw new GameSessionError(error instanceof Error && /Stale/.test(error.message)
          ? "STALE_GAME_VERSION" : "ILLEGAL_ACTION");
      }
      const nextDeadline = next.phase === "betting" ? new Date(Date.now() + next.rules.turnTimeoutSeconds * 1_000) : null;
      await client.query(
        "UPDATE game_sessions SET phase = $2, version = $3, state = $4::jsonb, turn_deadline_at = $5, updated_at = now() WHERE room_code = $1",
        [roomCode, next.phase, next.version, JSON.stringify(next), nextDeadline],
      );
      if (next.phase === "complete") {
        await client.query(
          "UPDATE game_rooms SET status = 'finished', version = version + 1, updated_at = now() WHERE code = $1",
          [roomCode],
        );
      }
      const projection = projectGameState(roomCode, next, userId, members, nextDeadline);
      await client.query(
        "INSERT INTO game_action_receipts (room_code, user_id, idempotency_key, action, projection) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)",
        [roomCode, userId, idempotencyKey, JSON.stringify(action), JSON.stringify(projection)],
      );
      return projection;
    });
  }

  /**
   * Applies persisted deadlines using the same room -> session lock order as
   * player actions. Expired rows survive process restarts in Postgres.
   */
  async expireDueTurns(limit = 50, now = new Date()): Promise<Array<{ roomCode: string; recipients: Array<{ userId: string; view: PlayerGameView }> }>> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new GameSessionError("INVALID_TIMEOUT_BATCH");
    const due = await this.pool.query<{ room_code: string }>(
      "SELECT room_code FROM game_sessions WHERE phase = 'betting' AND turn_deadline_at <= $1 ORDER BY turn_deadline_at LIMIT $2",
      [now, limit],
    );
    const expired: Array<{ roomCode: string; recipients: Array<{ userId: string; view: PlayerGameView }> }> = [];
    for (const { room_code: roomCode } of due.rows) {
      const views = await this.transaction(async (client) => {
        const room = await client.query<{ status: string }>(
          "SELECT status FROM game_rooms WHERE code = $1 FOR UPDATE", [roomCode],
        );
        if (!room.rows[0] || room.rows[0].status !== "in_progress") return [];
        const locked = await client.query<SessionRow>(
          "SELECT room_code, state, version, turn_deadline_at FROM game_sessions WHERE room_code = $1 FOR UPDATE", [roomCode],
        );
        const session = locked.rows[0];
        if (!session || session.state.phase !== "betting" || !session.turn_deadline_at || session.turn_deadline_at.getTime() > now.getTime()) return [];
        const members = await this.members(client, roomCode);
        const next = applyTurnTimeout(session.state, session.version);
        const deadline = next.phase === "betting" ? new Date(now.getTime() + next.rules.turnTimeoutSeconds * 1_000) : null;
        await client.query(
          "UPDATE game_sessions SET phase = $2, version = $3, state = $4::jsonb, turn_deadline_at = $5, updated_at = now() WHERE room_code = $1",
          [roomCode, next.phase, next.version, JSON.stringify(next), deadline],
        );
        if (next.phase === "complete") {
          await client.query("UPDATE game_rooms SET status = 'finished', version = version + 1, updated_at = now() WHERE code = $1", [roomCode]);
        }
        return members.map((member) => ({
          userId: member.user_id,
          view: projectGameState(roomCode, next, member.user_id, members, deadline),
        }));
      });
      if (views.length) expired.push({ roomCode, recipients: views });
    }
    return expired;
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
