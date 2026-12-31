import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { removeUserFromSocketRoom } from "./socket-room-membership.js";

function waitForConnect(socket: ClientSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
}

test("leaving a room evicts every socket belonging to the user", async (t) => {
  const http = createServer();
  const io = new Server(http, { transports: ["websocket"] });
  io.on("connection", (socket) => {
    const userId = socket.handshake.auth.userId as string;
    void socket.join(`user:${userId}`);
    void socket.join("ABC234");
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const first = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "same-user" } });
  const second = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "same-user" } });
  const other = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "other-user" } });
  t.after(async () => {
    first.disconnect();
    second.disconnect();
    other.disconnect();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  await Promise.all([waitForConnect(first), waitForConnect(second), waitForConnect(other)]);

  removeUserFromSocketRoom(io, "same-user", "abc234");
  const userSockets = await io.in("user:same-user").fetchSockets();
  const otherSockets = await io.in("user:other-user").fetchSockets();
  assert.equal(userSockets.length, 2);
  assert.ok(userSockets.every((socket) => !socket.rooms.has("ABC234")));
  assert.equal(otherSockets.length, 1);
  assert.ok(otherSockets[0].rooms.has("ABC234"));
});

test("invalid room codes cannot trigger socket room eviction", async (t) => {
  const http = createServer();
  const io = new Server(http);
  t.after(async () => new Promise<void>((resolve) => io.close(() => resolve())));
  assert.doesNotThrow(() => removeUserFromSocketRoom(io, "user", "invalid"));
});
