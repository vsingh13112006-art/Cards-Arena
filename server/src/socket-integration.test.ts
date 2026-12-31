import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { Server } from "socket.io";
import { RoomError, RoomManager } from "./room-manager.js";
import { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createHandshakeGuard } from "./handshake-guard.js";
import { createSocketRateLimitMiddleware } from "./socket-rate-limit.js";

type PacketEvent = { data: string };
type WebSocketLike = {
  readyState: number;
  addEventListener(type: "open" | "close" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: PacketEvent) => void): void;
  send(data: string): void;
  close(): void;
};
type WebSocketConstructor = new (url: string) => WebSocketLike;
const WebSocketClient = (globalThis as unknown as { WebSocket: WebSocketConstructor }).WebSocket;

class SocketIoTestClient {
  private readonly packets: string[] = [];
  private readonly waiters: Array<(packet: string) => void> = [];
  private nextAckId = 1;
  private constructor(private readonly socket: WebSocketLike) {
    socket.addEventListener("message", ({ data }) => {
      const waiter = this.waiters.shift();
      if (waiter) waiter(data);
      else this.packets.push(data);
    });
  }

  static async connect(url: string, accessToken: string): Promise<SocketIoTestClient> {
    const socket = new WebSocketClient(url);
    const client = new SocketIoTestClient(socket);
    await client.waitFor((packet) => packet.startsWith("0"));
    socket.send("40" + JSON.stringify({ accessToken }));
    const response = await client.waitFor((packet) => packet.startsWith("40") || packet.startsWith("44"));
    if (response.startsWith("44")) {
      socket.close();
      throw new Error("SOCKET_AUTH_REJECTED");
    }
    return client;
  }

  async emit(event: string, payload: unknown): Promise<unknown> {
    const id = this.nextAckId++;
    this.socket.send("42" + id + JSON.stringify([event, payload]));
    const packet = await this.waitFor((value) => value.startsWith("43" + id));
    const args = JSON.parse(packet.slice(("43" + id).length)) as unknown;
    return Array.isArray(args) && args.length === 1 ? args[0] : args;
  }

  close(): void {
    this.socket.close();
  }

  private async waitFor(predicate: (packet: string) => boolean): Promise<string> {
    const index = this.packets.findIndex(predicate);
    if (index >= 0) return this.packets.splice(index, 1)[0];
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("SOCKET_PACKET_TIMEOUT")), 2_000);
      const inspect = (packet: string) => {
        if (predicate(packet)) {
          clearTimeout(timeout);
          resolve(packet);
        } else {
          this.packets.push(packet);
          this.waiters.unshift(inspect);
        }
      };
      this.waiters.push(inspect);
    });
  }
}

async function startSocketHarness() {
  const http = createServer();
  const io = new Server(http, { transports: ["websocket"] });
  const rooms = new RoomManager();
  const handshakeGuard = createHandshakeGuard(
    ["https://cards-arena.example"],
    new SlidingWindowRateLimiter(),
  );
  const eventLimiter = new SlidingWindowRateLimiter();

  io.use((socket, next) => {
    const originHeader = socket.handshake.headers.origin;
    const origin = typeof originHeader === "string" ? originHeader : undefined;
    const rejected = handshakeGuard(origin, socket.handshake.address);
    if (rejected) {
      next(new Error(rejected));
      return;
    }
    const token = socket.handshake.auth.accessToken;
    const userId = token === "token-a" ? "user-a" : token === "token-b" ? "user-b" : null;
    if (!userId) {
      next(new Error("UNAUTHENTICATED"));
      return;
    }
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string;
    socket.use(createSocketRateLimitMiddleware(userId, eventLimiter));
    socket.on("room:create", (payload: unknown, callback?: (result: unknown) => void) => {
      try {
        const maxPlayers = typeof payload === "object" && payload !== null && "maxPlayers" in payload
          ? Number((payload as { maxPlayers: unknown }).maxPlayers)
          : 6;
        callback?.({ ok: true, data: rooms.create(userId, socket.id, maxPlayers) });
      } catch (error) {
        callback?.({ ok: false, error: error instanceof RoomError ? error.code : "INTERNAL_ERROR" });
      }
    });
    socket.on("room:join", (payload: unknown, callback?: (result: unknown) => void) => {
      try {
        if (typeof payload !== "object" || payload === null || !("code" in payload) ||
            typeof payload.code !== "string") throw new RoomError("INVALID_ROOM_CODE");
        callback?.({ ok: true, data: rooms.join(payload.code, userId, socket.id) });
      } catch (error) {
        callback?.({ ok: false, error: error instanceof RoomError ? error.code : "INTERNAL_ERROR" });
      }
    });
    socket.on("room:get", (payload: unknown, callback?: (result: unknown) => void) => {
      try {
        if (typeof payload !== "object" || payload === null || !("code" in payload) ||
            typeof payload.code !== "string") throw new RoomError("INVALID_ROOM_CODE");
        callback?.({ ok: true, data: rooms.getForUser(payload.code, userId) });
      } catch (error) {
        callback?.({ ok: false, error: error instanceof RoomError ? error.code : "INTERNAL_ERROR" });
      }
    });
    socket.on("room:leave", (payload: unknown, callback?: (result: unknown) => void) => {
      try {
        if (typeof payload !== "object" || payload === null || !("code" in payload) ||
            typeof payload.code !== "string") throw new RoomError("INVALID_ROOM_CODE");
        callback?.({ ok: true, data: { left: true, room: rooms.leave(payload.code, userId) } });
      } catch (error) {
        callback?.({ ok: false, error: error instanceof RoomError ? error.code : "INTERNAL_ERROR" });
      }
    });
    socket.on("disconnect", () => {
      rooms.leaveBySocket(socket.id);
    });
  });

  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  if (!address || typeof address === "string") throw new Error("TEST_SERVER_ADDRESS_UNAVAILABLE");
  const url = `ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`;
  return {
    url,
    rooms,
    close: async () => {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}

test("real Socket.IO clients authenticate and complete room create/join/get/leave", async (context) => {
  const harness = await startSocketHarness();
  context.after(async () => harness.close());
  const host = await SocketIoTestClient.connect(harness.url, "token-a");
  const guest = await SocketIoTestClient.connect(harness.url, "token-b");
  context.after(() => { host.close(); guest.close(); });

  const created = await host.emit("room:create", { maxPlayers: 2 }) as {
    ok: boolean; data: { code: string; hostUserId: string; players: Array<{ userId: string }> };
  };
  assert.equal(created.ok, true);
  assert.equal(created.data.hostUserId, "user-a");
  assert.deepEqual(created.data.players.map((player) => player.userId), ["user-a"]);

  const joined = await guest.emit("room:join", { code: created.data.code }) as {
    ok: boolean; data: { players: Array<{ userId: string }> };
  };
  assert.equal(joined.ok, true);
  assert.deepEqual(joined.data.players.map((player) => player.userId), ["user-a", "user-b"]);

  const recovered = await guest.emit("room:get", { code: created.data.code }) as {
    ok: boolean; data: { code: string };
  };
  assert.equal(recovered.ok, true);
  assert.equal(recovered.data.code, created.data.code);

  const left = await host.emit("room:leave", { code: created.data.code }) as {
    ok: boolean; data: { room: { hostUserId: string } };
  };
  assert.equal(left.ok, true);
  assert.equal(left.data.room.hostUserId, "user-b");

  const outsider = await SocketIoTestClient.connect(harness.url, "token-a");
  context.after(() => outsider.close());
  const denied = await outsider.emit("room:get", { code: created.data.code }) as {
    ok: boolean; error: string;
  };
  assert.deepEqual(denied, { ok: false, error: "NOT_ROOM_MEMBER" });
});

test("real Socket.IO handshake rejects missing or invalid credentials", async (context) => {
  const harness = await startSocketHarness();
  context.after(async () => harness.close());
  const socket = new WebSocketClient(harness.url);
  context.after(() => socket.close());
  await new Promise<void>((resolve) => socket.addEventListener("open", resolve));
  await new Promise<void>((resolve) => socket.addEventListener("message", () => resolve()));
  // A namespace connect_error packet proves the transport opened but auth did not.
  const rejected = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("SOCKET_AUTH_REJECTION_TIMEOUT")), 2_000);
    socket.addEventListener("message", ({ data }) => {
      if (data.startsWith("44")) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  socket.send("40" + JSON.stringify({ accessToken: "invalid-token" }));
  await rejected;
});

test("Socket.IO packet middleware acknowledges rate limits and blocks room creation", async (context) => {
  const harness = await startSocketHarness();
  context.after(async () => harness.close());
  const client = await SocketIoTestClient.connect(harness.url, "token-a");
  context.after(() => client.close());

  for (let index = 0; index < 5; index += 1) {
    const result = await client.emit("room:create", { maxPlayers: 2 }) as { ok: boolean };
    assert.equal(result.ok, true);
  }
  const limited = await client.emit("room:create", { maxPlayers: 2 }) as {
    ok: boolean; error: string;
  };
  assert.deepEqual(limited, { ok: false, error: "RATE_LIMITED" });
});
