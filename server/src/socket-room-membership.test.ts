import assert from "node:assert/strict";
import test from "node:test";
import { RoomError } from "./room-manager.js";
import { joinSocketRoomIfMember } from "./socket-room-membership.js";

test("late room subscription is rolled back when membership was concurrently removed", async () => {
  const rooms = new Set<string>();
  const socket = {
    join: async (room: string) => { rooms.add(room); },
    leave: async (room: string) => { rooms.delete(room); },
  };

  await assert.rejects(
    joinSocketRoomIfMember(socket, "abc234", async () => {
      throw new RoomError("NOT_ROOM_MEMBER");
    }),
    (error: unknown) => error instanceof RoomError && error.code === "NOT_ROOM_MEMBER",
  );
  assert.equal(rooms.has("ABC234"), false);
});

test("room subscription remains active when membership verification succeeds", async () => {
  const rooms = new Set<string>();
  const socket = {
    join: async (room: string) => { rooms.add(room); },
    leave: async (room: string) => { rooms.delete(room); },
  };

  await joinSocketRoomIfMember(socket, "abc234", async () => ({ code: "ABC234" }));
  assert.equal(rooms.has("ABC234"), true);
});

test("invalid room codes are rejected before socket subscription", async () => {
  let joined = false;
  const socket = {
    join: async () => { joined = true; },
    leave: async () => undefined,
  };
  await assert.rejects(joinSocketRoomIfMember(socket, "invalid", async () => undefined), {
    code: "INVALID_ROOM_CODE",
  });
  assert.equal(joined, false);
});
