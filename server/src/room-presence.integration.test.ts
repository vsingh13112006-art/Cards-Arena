import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { broadcastRoomPresence, getRoomPresence } from "./room-presence.js";
import type { PublicRoom } from "./room-manager.js";

function waitForConnect(socket: ClientSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
}

test("room presence counts authenticated users, not individual tabs", async (t) => {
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
  const host = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "host" } });
  const guestA = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "guest" } });
  const guestB = createClient(url, { transports: ["websocket"], reconnection: false, auth: { userId: "guest" } });
  t.after(async () => {
    host.disconnect(); guestA.disconnect(); guestB.disconnect();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  await Promise.all([waitForConnect(host), waitForConnect(guestA), waitForConnect(guestB)]);

  const room: PublicRoom = {
    code: "ABC234", hostUserId: "host", createdAt: Date.now(), maxPlayers: 3,
    players: [{ userId: "host", seat: 0 }, { userId: "guest", seat: 1 }, { userId: "offline", seat: 2 }],
  };
  const snapshot = await getRoomPresence(io, room);
  assert.deepEqual(snapshot, { roomCode: "ABC234", onlineUserIds: ["host", "guest"] });

  const received = new Promise<{ roomCode: string; onlineUserIds: string[] }>((resolve) => {
    host.once("room:presence", resolve);
  });
  await broadcastRoomPresence(io, room);
  assert.deepEqual(await received, snapshot);

  guestA.disconnect();
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  const afterOneDeviceLeaves = await getRoomPresence(io, room);
  assert.ok(afterOneDeviceLeaves.onlineUserIds.includes("guest"));
  guestB.disconnect();
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
  const afterAllDevicesLeave = await getRoomPresence(io, room);
  assert.ok(!afterAllDevicesLeave.onlineUserIds.includes("guest"));
});
