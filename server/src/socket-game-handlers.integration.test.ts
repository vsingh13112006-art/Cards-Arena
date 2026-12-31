import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { GameSessionError, type PlayerGameView } from "./game-session.js";
import { registerGameSocketHandlers } from "./socket-game-handlers.js";

const origin = "https://cards-arena.example";

function waitFor<T extends unknown[]>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, (...args: T) => resolve(args)));
}

function request<T>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(1_500).emit(event, payload, (error: Error | null, result: T) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

const persistedTurnDeadlineAt = Date.now() + 30_000;

function viewFor(userId: string, version = 1): PlayerGameView {
  return {
    roomCode: "ABC234",
    phase: "betting",
    version,
    pot: 20,
    currentBlindStake: 10,
    turnPlayerId: 0,
    raiseCount: 0,
    turnDeadlineAt: persistedTurnDeadlineAt,
    players: [
      { id: 0, name: "Player 1", chips: 4_990, mode: "blind", status: "active",
        cards: userId === "user-a" ? [{ suit: "hearts", rank: "A" }] : null, isYou: userId === "user-a" },
      { id: 1, name: "Player 2", chips: 4_990, mode: "blind", status: "active",
        cards: userId === "user-b" ? [{ suit: "spades", rank: "K" }] : null, isYou: userId === "user-b" },
    ],
    legalActions: null,
    result: null,
    history: [],
  } as unknown as PlayerGameView;
}

async function harness() {
  const http = createServer();
  const io = new Server(http, { transports: ["websocket"] });
  const room = { code: "ABC234", hostUserId: "user-a", createdAt: Date.now(), maxPlayers: 2,
    players: [{ userId: "user-a", seat: 0 }, { userId: "user-b", seat: 1 }] };
  const rooms = {
    getForUser: async (_code: string, userId: string) => {
      if (!room.players.some((player) => player.userId === userId)) throw new GameSessionError("NOT_ROOM_MEMBER");
      return room;
    },
  };
  let currentVersion = 1;
  const games = {
    start: async (code: string, userId: string) => {
      if (code !== room.code) throw new GameSessionError("ROOM_NOT_FOUND");
      if (userId !== room.hostUserId) throw new GameSessionError("HOST_ONLY");
      return viewFor(userId, currentVersion);
    },
    get: async (code: string, userId: string) => {
      if (code !== room.code) throw new GameSessionError("ROOM_NOT_FOUND");
      if (!room.players.some((player) => player.userId === userId)) throw new GameSessionError("NOT_ROOM_MEMBER");
      return viewFor(userId, currentVersion);
    },
    act: async (code: string, userId: string, version: number) => {
      if (code !== room.code) throw new GameSessionError("ROOM_NOT_FOUND");
      if (!room.players.some((player) => player.userId === userId)) throw new GameSessionError("NOT_ROOM_MEMBER");
      if (version !== currentVersion) throw new GameSessionError("STALE_GAME_VERSION");
      currentVersion += 1;
      return viewFor(userId, currentVersion);
    },
  };
  io.on("connection", (socket) => {
    const userId = socket.handshake.auth.accessToken as string;
    socket.data.userId = userId;
    registerGameSocketHandlers(socket, {
      io,
      rooms: rooms as never,
      games: games as never,
      userId,
    });
    void socket.join(`user:${userId}`);
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  if (!address || typeof address === "string") throw new Error("TEST_SERVER_ADDRESS_UNAVAILABLE");
  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() { await new Promise<void>((resolve) => io.close(() => resolve())); },
  };
}

function connect(url: string, userId: string): ClientSocket {
  return createClient(url, {
    transports: ["websocket"],
    reconnection: false,
    timeout: 1_500,
    auth: { accessToken: userId },
    extraHeaders: { Origin: origin },
  });
}

test("production game socket handlers start, recover, broadcast private views and reject outsiders", async (t) => {
  const server = await harness();
  t.after(async () => server.close());
  const host = connect(server.url, "user-a");
  const guest = connect(server.url, "user-b");
  const outsider = connect(server.url, "outsider");
  t.after(() => { host.disconnect(); guest.disconnect(); outsider.disconnect(); });
  await Promise.all([waitFor(host, "connect"), waitFor(guest, "connect"), waitFor(outsider, "connect")]);

  const hostUpdate = waitFor<[PlayerGameView]>(host, "game:updated");
  const guestUpdate = waitFor<[PlayerGameView]>(guest, "game:updated");
  const started = await request<{ ok: boolean; data: PlayerGameView }>(host, "game:start", { code: "ABC234" });
  assert.equal(started.ok, true);
  const [hostView] = await hostUpdate;
  const [guestView] = await guestUpdate;
  assert.ok(hostView.players[0].cards);
  assert.equal(hostView.players[1].cards, null);
  assert.equal(guestView.players[0].cards, null);
  assert.ok(guestView.players[1].cards);

  const recovered = await request<{ ok: boolean; data: PlayerGameView }>(guest, "game:get", { code: "ABC234" });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.data.players[0].cards, null);
  assert.ok(recovered.data.players[1].cards);

  const denied = await request<{ ok: boolean; error: string }>(outsider, "game:get", { code: "ABC234" });
  assert.deepEqual(denied, { ok: false, error: "NOT_ROOM_MEMBER" });

  const hostActionUpdate = waitFor<[PlayerGameView]>(host, "game:updated");
  const guestActionUpdate = waitFor<[PlayerGameView]>(guest, "game:updated");
  const action = await request<{ ok: boolean; data: PlayerGameView }>(host, "game:action", {
    code: "ABC234",
    expectedVersion: started.data.version,
    idempotencyKey: "socket-integration-action-01",
    action: { type: "view" },
  });
  assert.equal(action.ok, true);
  assert.equal(action.data.version, started.data.version + 1);
  const [afterHost] = await hostActionUpdate;
  const [afterGuest] = await guestActionUpdate;
  assert.ok(afterHost.players[0].cards);
  assert.equal(afterHost.players[1].cards, null);
  assert.equal(afterGuest.players[0].cards, null);
  assert.ok(afterGuest.players[1].cards);

  // A fresh authenticated socket for the same user must recover the persisted
  // projection without receiving another player's private cards.
  guest.disconnect();
  const reconnectedGuest = connect(server.url, "user-b");
  t.after(() => reconnectedGuest.disconnect());
  await waitFor(reconnectedGuest, "connect");
  const recoveredAfterReconnect = await request<{ ok: boolean; data: PlayerGameView }>(
    reconnectedGuest,
    "game:get",
    { code: "ABC234" },
  );
  assert.equal(recoveredAfterReconnect.ok, true);
  assert.equal(recoveredAfterReconnect.data.version, action.data.version);
  assert.equal(recoveredAfterReconnect.data.players[0].cards, null);
  assert.ok(recoveredAfterReconnect.data.players[1].cards);
  assert.equal(recoveredAfterReconnect.data.turnDeadlineAt, action.data.turnDeadlineAt);
});
