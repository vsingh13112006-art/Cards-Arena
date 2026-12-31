import type { Socket, Server } from "socket.io";
import { RoomError } from "./room-manager.js";

/**
 * Subscribe first, then re-check durable membership. If a concurrent leave
 * committed before the subscription completed, undo the late subscription.
 * If leave commits after verification, its user-room eviction runs afterward.
 */
export async function joinSocketRoomIfMember(
  socket: Pick<Socket, "join" | "leave">,
  roomCode: string,
  verifyMembership: () => Promise<unknown>,
): Promise<void> {
  const normalizedCode = roomCode.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(normalizedCode)) {
    throw new RoomError("INVALID_ROOM_CODE");
  }

  await socket.join(normalizedCode);
  try {
    await verifyMembership();
  } catch (error) {
    await socket.leave(normalizedCode);
    throw error;
  }
}

/** Evict every tab/device belonging to a user after durable membership removal. */
export function removeUserFromSocketRoom(io: Server, userId: string, roomCode: string): void {
  const normalizedCode = roomCode.trim().toUpperCase();
  if (!userId || !/^[A-HJ-NP-Z2-9]{6}$/.test(normalizedCode)) return;
  io.in(`user:${userId}`).socketsLeave(normalizedCode);
}
