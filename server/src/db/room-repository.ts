import { randomInt } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { RoomError, type PublicRoom } from "../room-manager.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

type RoomRow = {
  code: string;
  host_user_id: string;
  created_at: Date;
  max_players: number;
  status: string;
};

type MemberRow = {
  user_id: string;
  seat: number;
};

export class DatabaseRoomRepository {
  constructor(private readonly pool: Pool) {}

  async create(userId: string, maxPlayers = 6): Promise<PublicRoom> {
    if (!userId) throw new RoomError("INVALID_MEMBER");
    if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 6) {
      throw new RoomError("INVALID_MAX_PLAYERS");
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = makeCode();
      try {
        return await this.transaction(async (client) => {
          const inserted = await client.query<RoomRow>(
            `INSERT INTO game_rooms (code, host_user_id, max_players)
             VALUES ($1, $2, $3)
             RETURNING code, host_user_id, created_at, max_players, status`,
            [code, userId, maxPlayers],
          );
          await client.query(
            "INSERT INTO room_members (room_code, user_id, seat) VALUES ($1, $2, 0)",
            [code, userId],
          );
          return this.toPublicRoom(inserted.rows[0], [{ user_id: userId, seat: 0 }]);
        });
      } catch (error) {
        if (this.isUniqueViolation(error)) continue;
        throw error;
      }
    }
    throw new RoomError("ROOM_CODE_UNAVAILABLE");
  }

  async join(input: string, userId: string): Promise<PublicRoom> {
    const code = this.normalizeCode(input);
    return this.transaction(async (client) => {
      const room = await this.lockRoom(client, code);
      if (room.status !== "lobby") throw new RoomError("ROOM_NOT_JOINABLE");
      const members = await this.readMembers(client, code);
      if (members.some((member) => member.user_id === userId)) {
        throw new RoomError("ALREADY_IN_ROOM");
      }
      if (members.length >= room.max_players) throw new RoomError("ROOM_FULL");

      const occupied = new Set(members.map((member) => member.seat));
      let seat = 0;
      while (occupied.has(seat)) seat += 1;
      await client.query(
        "INSERT INTO room_members (room_code, user_id, seat) VALUES ($1, $2, $3)",
        [code, userId, seat],
      );
      await client.query(
        "UPDATE game_rooms SET version = version + 1, updated_at = now() WHERE code = $1",
        [code],
      );
      return this.toPublicRoom(room, [...members, { user_id: userId, seat }]);
    });
  }

  async leave(input: string, userId: string): Promise<PublicRoom | null> {
    const code = this.normalizeCode(input);
    return this.transaction(async (client) => {
      const room = await this.lockRoom(client, code);
      if (room.status === "in_progress") throw new RoomError("GAME_IN_PROGRESS");
      const members = await this.readMembers(client, code);
      if (!members.some((member) => member.user_id === userId)) {
        throw new RoomError("NOT_ROOM_MEMBER");
      }

      await client.query(
        "DELETE FROM room_members WHERE room_code = $1 AND user_id = $2",
        [code, userId],
      );
      const remaining = members.filter((member) => member.user_id !== userId);
      if (remaining.length === 0) {
        await client.query("DELETE FROM game_rooms WHERE code = $1", [code]);
        return null;
      }

      const nextHost = room.host_user_id === userId ? remaining[0].user_id : room.host_user_id;
      await client.query(
        "UPDATE game_rooms SET host_user_id = $2, version = version + 1, updated_at = now() WHERE code = $1",
        [code, nextHost],
      );
      return this.toPublicRoom({ ...room, host_user_id: nextHost }, remaining);
    });
  }

  async getForUser(input: string, userId: string): Promise<PublicRoom> {
    const code = this.normalizeCode(input);
    // Share-lock the parent room while checking membership. Leave/delete takes
    // an exclusive room lock, so a reconnect cannot restore a stale membership.
    return this.transaction(async (client) => {
      const roomResult = await client.query<RoomRow>(
        "SELECT code, host_user_id, created_at, max_players, status FROM game_rooms WHERE code = $1 FOR SHARE",
        [code],
      );
      const room = roomResult.rows[0];
      if (!room) throw new RoomError("ROOM_NOT_FOUND");
      const members = await this.readMembers(client, code);
      if (!members.some((member) => member.user_id === userId)) {
        throw new RoomError("NOT_ROOM_MEMBER");
      }
      return this.toPublicRoom(room, members);
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private async lockRoom(client: PoolClient, code: string): Promise<RoomRow> {
    const result = await client.query<RoomRow>(
      "SELECT code, host_user_id, created_at, max_players, status FROM game_rooms WHERE code = $1 FOR UPDATE",
      [code],
    );
    if (!result.rows[0]) throw new RoomError("ROOM_NOT_FOUND");
    return result.rows[0];
  }

  private async readMembers(client: PoolClient, code: string): Promise<MemberRow[]> {
    const result = await client.query<MemberRow>(
      "SELECT user_id, seat FROM room_members WHERE room_code = $1 ORDER BY seat",
      [code],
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
      // A failed rollback must not hide the original query/constraint error.
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the failure that caused the transaction to abort.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private normalizeCode(input: string): string {
    if (typeof input !== "string" || !/^[A-HJ-NP-Z2-9]{6}$/i.test(input.trim())) {
      throw new RoomError("INVALID_ROOM_CODE");
    }
    return input.trim().toUpperCase();
  }

  private toPublicRoom(room: RoomRow, members: MemberRow[]): PublicRoom {
    return {
      code: room.code,
      hostUserId: room.host_user_id,
      createdAt: new Date(room.created_at).getTime(),
      maxPlayers: room.max_players,
      players: members.map(({ user_id, seat }) => ({ userId: user_id, seat })),
    };
  }

  private isUniqueViolation(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error &&
      (error as { code?: unknown }).code === "23505";
  }
}
