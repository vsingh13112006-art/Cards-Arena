import assert from "node:assert/strict";
import test from "node:test";
import { broadcastRoomPresence, getRoomPresence } from "./room-presence.js";
import type { PublicRoom } from "./room-manager.js";

const room: PublicRoom = {
  code: "ABC234",
  hostUserId: "user-a",
  createdAt: 1,
  maxPlayers: 4,
  players: [
    { userId: "user-a", seat: 0 },
    { userId: "user-b", seat: 1 },
    { userId: "user-c", seat: 2 },
  ],
};

test("room presence counts a user once when multiple authenticated sockets are connected", async () => {
  const socketCounts = new Map([
    ["user:user-a", 2],
    ["user:user-b", 1],
    ["user:user-c", 0],
  ]);
  const io = {
    in: (roomName: string) => ({
      fetchSockets: async () => Array.from(
        { length: socketCounts.get(roomName) ?? 0 },
        (_, index) => ({ id: `${roomName}-socket-${index}` }),
      ),
    }),
  };

  const presence = await getRoomPresence(io as never, room);

  assert.deepEqual(presence, {
    roomCode: "ABC234",
    onlineUserIds: ["user-a", "user-b"],
  });
});

test("room presence broadcast targets the room and publishes the current online members", async () => {
  const emitted: Array<{ room: string; event: string; payload: unknown }> = [];
  const io = {
    in: (roomName: string) => ({
      fetchSockets: async () => roomName === "user:user-b" ? [{ id: "guest-tab" }] : [],
    }),
    to: (roomName: string) => ({
      emit: (event: string, payload: unknown) => emitted.push({ room: roomName, event, payload }),
    }),
  };

  await broadcastRoomPresence(io as never, room);

  assert.deepEqual(emitted, [{
    room: "ABC234",
    event: "room:presence",
    payload: { roomCode: "ABC234", onlineUserIds: ["user-b"] },
  }]);
});
