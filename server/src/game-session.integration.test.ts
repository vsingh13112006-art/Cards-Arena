import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { GameSessionError, GameSessionRepository } from "./game-session.js";

const databaseUrl = process.env.CARDS_ARENA_TEST_DATABASE_URL;

test("PostgreSQL game-session concurrency, idempotency, authorization and settlement", {
  skip: !databaseUrl ? "Set CARDS_ARENA_TEST_DATABASE_URL to run PostgreSQL integration tests" : false,
}, async (t) => {
  if (!databaseUrl) return;
  const admin = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = `cards_arena_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 8,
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
      status text NOT NULL,
      max_players integer NOT NULL DEFAULT 6,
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
    CREATE TABLE game_sessions (
      room_code varchar(6) PRIMARY KEY REFERENCES game_rooms(code) ON DELETE CASCADE,
      phase text NOT NULL,
      version integer NOT NULL,
      state jsonb NOT NULL,
      turn_deadline_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE game_action_receipts (
      room_code varchar(6) NOT NULL REFERENCES game_sessions(room_code) ON DELETE CASCADE,
      user_id text NOT NULL,
      idempotency_key varchar(128) NOT NULL,
      action jsonb NOT NULL,
      projection jsonb NOT NULL,
      PRIMARY KEY (room_code, user_id, idempotency_key)
    );
  `);

  const repository = new GameSessionRepository(pool);
  async function startRoom(code: string) {
    await pool.query(
      "INSERT INTO game_rooms (code, host_user_id, status) VALUES ($1, 'user-a', 'lobby')",
      [code],
    );
    await pool.query(
      "INSERT INTO room_members (room_code, user_id, seat) VALUES ($1, 'user-a', 0), ($1, 'user-b', 1)",
      [code],
    );
    return repository.start(code, "user-a");
  }

  // The database room capacity is authoritative: a corrupted/legacy room
  // with more members than max_players must never deal extra hands.
  await pool.query(
    "INSERT INTO game_rooms (code, host_user_id, status, max_players) VALUES ('FGH678', 'user-a', 'lobby', 6)",
  );
  await pool.query(
    "INSERT INTO room_members (room_code, user_id, seat) VALUES " +
    Array.from({ length: 7 }, (_, seat) => `('FGH678', 'user-${String.fromCharCode(97 + seat)}', ${seat})`).join(", "),
  );
  await assert.rejects(
    repository.start("FGH678", "user-a"),
    (error: unknown) => error instanceof GameSessionError && error.code === "INVALID_PLAYER_COUNT",
  );
  const overCapacitySession = await pool.query(
    "SELECT room_code FROM game_sessions WHERE room_code = 'FGH678'",
  );
  assert.equal(overCapacitySession.rowCount, 0, "over-capacity rooms must not create a game session");

  // Only the authenticated host may start, and concurrent start requests
  // must serialize to exactly one dealt session.
  await pool.query(
    "INSERT INTO game_rooms (code, host_user_id, status, max_players) VALUES ('FGH789', 'user-a', 'lobby', 6)",
  );
  await pool.query(
    "INSERT INTO room_members (room_code, user_id, seat) VALUES ('FGH789', 'user-a', 0), ('FGH789', 'user-b', 1)",
  );
  await assert.rejects(
    repository.start("FGH789", "user-b"),
    (error: unknown) => error instanceof GameSessionError && error.code === "HOST_ONLY",
  );
  const simultaneousStarts = await Promise.allSettled([
    repository.start("FGH789", "user-a"),
    repository.start("FGH789", "user-a"),
  ]);
  assert.equal(simultaneousStarts.filter((result) => result.status === "fulfilled").length, 1);
  const rejectedStart = simultaneousStarts.find((result) => result.status === "rejected");
  assert.ok(rejectedStart && rejectedStart.status === "rejected");
  assert.ok(rejectedStart.reason instanceof GameSessionError);
  assert.equal(rejectedStart.reason.code, "ROOM_NOT_STARTABLE");
  const startedRows = await pool.query(
    "SELECT COUNT(*)::int AS count FROM game_sessions WHERE room_code = 'FGH789'",
  );
  assert.equal(startedRows.rows[0].count, 1);
  const startedRoom = await pool.query(
    "SELECT status FROM game_rooms WHERE code = 'FGH789'",
  );
  assert.equal(startedRoom.rows[0].status, "in_progress");

  const duplicateStart = await startRoom("ABC234");

  // A non-member must not create a receipt or mutate the game, even with a
  // syntactically valid action and idempotency key.
  await assert.rejects(
    repository.act("ABC234", "outsider", duplicateStart.version, "outsider-action-0001", { type: "view" }),
    (error: unknown) => error instanceof GameSessionError && error.code === "NOT_ROOM_MEMBER",
  );
  // Membership alone is insufficient: only the current turn owner may act.
  await assert.rejects(
    repository.act("ABC234", "user-b", duplicateStart.version, "wrong-turn-action-001", { type: "view" }),
    (error: unknown) => error instanceof GameSessionError && error.code === "ILLEGAL_ACTION",
  );
  const unchangedAfterRejectedActions = await pool.query(
    "SELECT version, state FROM game_sessions WHERE room_code = 'ABC234'",
  );
  assert.equal(unchangedAfterRejectedActions.rows[0].version, duplicateStart.version);
  assert.equal(unchangedAfterRejectedActions.rows[0].state.history.length, 0);
  const rejectedActionReceipts = await pool.query(
    "SELECT COUNT(*)::int AS count FROM game_action_receipts WHERE room_code = 'ABC234'",
  );
  assert.equal(rejectedActionReceipts.rows[0].count, 0);

  const duplicateKey = "same-action-key-0001";
  const duplicateResults = await Promise.all([
    repository.act("ABC234", "user-a", duplicateStart.version, duplicateKey, { type: "view" }),
    repository.act("ABC234", "user-a", duplicateStart.version, duplicateKey, { type: "view" }),
  ]);
  assert.deepEqual(duplicateResults[0], duplicateResults[1]);
  assert.equal(duplicateResults[0].version, 1);
  assert.equal(duplicateResults[0].history.filter((entry) => entry.action === "view").length, 1);
  await assert.rejects(
    repository.act("ABC234", "user-a", 1, duplicateKey, { type: "pack" }),
    (error: unknown) => error instanceof GameSessionError && error.code === "IDEMPOTENCY_KEY_REUSED",
  );

  await assert.rejects(
    repository.get("ABC234", "outsider"),
    (error: unknown) => error instanceof GameSessionError && error.code === "NOT_ROOM_MEMBER",
  );

  const concurrentStart = await startRoom("BCD345");
  const concurrent = await Promise.allSettled([
    repository.act("BCD345", "user-a", concurrentStart.version, "concurrent-action-0001", { type: "view" }),
    repository.act("BCD345", "user-a", concurrentStart.version, "concurrent-action-0002", { type: "view" }),
  ]);
  assert.equal(concurrent.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = concurrent.find((result) => result.status === "rejected");
  assert.ok(rejected && rejected.status === "rejected");
  assert.ok(rejected.reason instanceof GameSessionError);
  assert.equal(rejected.reason.code, "STALE_GAME_VERSION");

  const settlementStart = await startRoom("CDE456");
  const initialChips = settlementStart.players.reduce((sum, player) => sum + player.chips, 0);
  let view = await repository.act("CDE456", "user-a", settlementStart.version, "settlement-view-0001", { type: "view" });
  view = await repository.act("CDE456", "user-a", view.version, "settlement-chaal-a001", { type: "chaal" });
  view = await repository.act("CDE456", "user-b", view.version, "settlement-chaal-b001", { type: "chaal" });
  const showVersion = view.version;
  const showKey = "settlement-showdown-001";
  view = await repository.act("CDE456", "user-a", showVersion, showKey, { type: "show" });
  const replayedShow = await repository.act("CDE456", "user-a", showVersion, showKey, { type: "show" });
  assert.deepEqual(replayedShow, view, "retry after settlement must replay the committed result");
  assert.equal(view.phase, "complete");
  assert.equal(view.pot, 0);
  assert.equal(view.players.reduce((sum, player) => sum + player.chips, 0), initialChips);
  assert.ok(view.players.every((player) => player.cards !== null), "completed showdown reveals cards to seated players");

  const foldSettlementStart = await startRoom("DEF678");
  const foldSettlementKey = "fold-settlement-action-01";
  const foldSettlement = await repository.act(
    "DEF678",
    "user-a",
    foldSettlementStart.version,
    foldSettlementKey,
    { type: "pack" },
  );
  const foldSettlementRetry = await repository.act(
    "DEF678",
    "user-a",
    foldSettlementStart.version,
    foldSettlementKey,
    { type: "pack" },
  );
  assert.deepEqual(foldSettlementRetry, foldSettlement, "terminal Pack retries must replay the committed settlement");
  assert.equal(foldSettlement.phase, "complete");
  assert.equal(foldSettlement.result?.reason, "last-player-standing");
  assert.deepEqual(foldSettlement.result?.winners, [1]);
  assert.equal(foldSettlement.pot, 0);
  assert.equal(foldSettlement.players[1].chips, 5_010);
  assert.equal(foldSettlement.players.reduce((sum, player) => sum + player.chips, 0), 10_000);
  const finishedFoldRoom = await pool.query(
    "SELECT status FROM game_rooms WHERE code = 'DEF678'",
  );
  assert.equal(finishedFoldRoom.rows[0].status, "finished");

  const timeoutStart = await startRoom("DEF567");
  await pool.query(
    "UPDATE game_sessions SET turn_deadline_at = now() - interval '1 second' WHERE room_code = $1",
    ["DEF567"],
  );
  const expiredTurns = await repository.expireDueTurns(10, new Date());
  assert.equal(expiredTurns.length, 1);
  assert.equal(expiredTurns[0].roomCode, "DEF567");
  assert.equal(expiredTurns[0].recipients.length, 2);
  const timedOutView = await repository.get("DEF567", "user-a");
  assert.equal(timedOutView.version, timeoutStart.version + 1);
  assert.equal(timedOutView.history.at(-1)?.action, "pack");
  assert.equal(timedOutView.players[0].status, "folded");
  assert.equal(await repository.expireDueTurns(10, new Date()).then((items) => items.length), 0);

  const actionRaceStart = await startRoom("EFG678");
  await pool.query(
    "UPDATE game_sessions SET turn_deadline_at = now() - interval '1 second' WHERE room_code = $1",
    ["EFG678"],
  );
  const race = await Promise.allSettled([
    repository.act("EFG678", "user-a", actionRaceStart.version, "expired-turn-action-0001", { type: "view" }),
    repository.expireDueTurns(10, new Date()),
  ]);
  const raceView = await repository.get("EFG678", "user-a");
  assert.equal(raceView.version, actionRaceStart.version + 1);
  assert.equal(raceView.history.filter((entry) => entry.action === "pack").length, 1);
  assert.equal(raceView.history.filter((entry) => entry.action === "view").length, 0);
  assert.ok(race.some((result) => result.status === "fulfilled"));

  // Bounded concurrency smoke test: 16 independent rooms share an 8-connection
  // pool. This exercises transaction contention without brittle timing gates.
  const roomCodes = [
    "GHA234", "GHJ234", "GHK234", "GHL234",
    "GHM234", "GHN234", "GHP234", "GHQ234",
    "GHR234", "GHS234", "GHT234", "GHU234",
    "GHV234", "GHW234", "GHX234", "GHY234",
  ];
  const loadStartedAt = performance.now();
  const loadStarts = await Promise.all(roomCodes.map((code) => startRoom(code)));
  const loadReads = await Promise.all(roomCodes.flatMap((code) => [
    repository.get(code, "user-a"),
    repository.get(code, "user-b"),
  ]));
  assert.equal(loadReads.length, 32);
  assert.ok(loadReads.every((snapshot) => snapshot.players.length === 2));

  const loadActions = await Promise.all(loadStarts.map((snapshot, index) =>
    repository.act(
      roomCodes[index],
      "user-a",
      snapshot.version,
      `load-view-${roomCodes[index]}-0001`,
      { type: "view" },
    ),
  ));
  assert.equal(loadActions.length, 16);
  assert.ok(loadActions.every((snapshot, index) => snapshot.version === loadStarts[index].version + 1));
  const loadDurationMs = Math.round(performance.now() - loadStartedAt);
  console.info(
    `[load-smoke] rooms=16 pool=8 reads=32 writes=16 duration_ms=${loadDurationMs}`,
  );
});
