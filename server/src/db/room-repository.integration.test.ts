import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { DatabaseRoomRepository } from "./room-repository.js";
import { RoomError } from "../room-manager.js";

const databaseUrl = process.env.CARDS_ARENA_TEST_DATABASE_URL;

test("PostgreSQL room membership serializes duplicate joins, enforces capacity and transfers host", {
  skip: !databaseUrl ? "Set CARDS_ARENA_TEST_DATABASE_URL to run PostgreSQL integration tests" : false,
}, async (t) => {
  if (!databaseUrl) return;
  const admin = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = `cards_arena_rooms_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 4,
    options: `-c search_path=${schema}`,
  });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  });

  await pool.query(`
    CREATE TABLE game_rooms (
      code varchar(6) PRIMARY KEY,
      host_user_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      max_players integer NOT NULL,
      status text NOT NULL DEFAULT 'lobby',
      version integer NOT NULL DEFAULT 1,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE room_members (
      room_code varchar(6) NOT NULL REFERENCES game_rooms(code) ON DELETE CASCADE,
      user_id text NOT NULL,
      seat integer NOT NULL,
      PRIMARY KEY (room_code, user_id),
      UNIQUE (room_code, seat)
    );
  `);

  const rooms = new DatabaseRoomRepository(pool);
  const created = await rooms.create("user-host", 3);
  assert.equal(created.players.length, 1);
  assert.equal(created.hostUserId, "user-host");

  const duplicateJoins = await Promise.allSettled([
    rooms.join(created.code, "user-guest"),
    rooms.join(created.code, "user-guest"),
  ]);
  assert.equal(duplicateJoins.filter((result) => result.status === "fulfilled").length, 1);
  const rejectedDuplicate = duplicateJoins.find((result) => result.status === "rejected");
  assert.ok(rejectedDuplicate && rejectedDuplicate.status === "rejected");
  assert.ok(rejectedDuplicate.reason instanceof RoomError);
  assert.equal(rejectedDuplicate.reason.code, "ALREADY_IN_ROOM");

  const joined = await rooms.join(created.code, "user-third");
  assert.equal(joined.players.length, 3);
  await assert.rejects(
    rooms.join(created.code, "user-fourth"),
    (error: unknown) => error instanceof RoomError && error.code === "ROOM_FULL",
  );

  const afterHostLeaves = await rooms.leave(created.code, "user-host");
  assert.ok(afterHostLeaves);
  assert.equal(afterHostLeaves.hostUserId, "user-guest");
  assert.deepEqual(
    afterHostLeaves.players.map((player) => player.seat),
    [0, 1],
  );

  const recovered = await rooms.getForUser(created.code, "user-guest");
  assert.equal(recovered.players.length, 2);
  await assert.rejects(
    rooms.getForUser(created.code, "user-host"),
    (error: unknown) => error instanceof RoomError && error.code === "NOT_ROOM_MEMBER",
  );

  // Socket disconnects deliberately do not delete durable membership. A host
  // can reconnect with a fresh socket and recover the same host-owned room.
  const reconnectRoom = await rooms.create("reconnecting-host", 3);
  await rooms.join(reconnectRoom.code, "reconnect-guest");
  const recoveredHostRoom = await rooms.getForUser(reconnectRoom.code, "reconnecting-host");
  assert.equal(recoveredHostRoom.hostUserId, "reconnecting-host");
  assert.deepEqual(recoveredHostRoom.players.map((player) => player.userId), [
    "reconnecting-host",
    "reconnect-guest",
  ]);

  // Concurrent departures are serialized by the parent-room row lock. The
  // final remaining member must become host regardless of lock acquisition order.
  const concurrentRoom = await rooms.create("concurrent-host", 3);
  await rooms.join(concurrentRoom.code, "concurrent-guest");
  await rooms.join(concurrentRoom.code, "concurrent-successor");
  await Promise.all([
    rooms.leave(concurrentRoom.code, "concurrent-host"),
    rooms.leave(concurrentRoom.code, "concurrent-guest"),
  ]);
  const afterConcurrentDepartures = await rooms.getForUser(
    concurrentRoom.code,
    "concurrent-successor",
  );
  assert.equal(afterConcurrentDepartures.hostUserId, "concurrent-successor");
  assert.deepEqual(afterConcurrentDepartures.players.map((player) => player.userId), [
    "concurrent-successor",
  ]);
});
