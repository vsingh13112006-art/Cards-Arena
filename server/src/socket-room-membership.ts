import type { Server } from "socket.io";

/**
 * A user may have multiple authenticated sockets (tabs/devices) attached to
 * the same room. Removing membership must evict every one of those sockets,
 * not only the socket that sent room:leave.
 */
export function removeUserFromSocketRoom(io: Server, userId: string, roomCode: string): void {
  const normalizedCode = roomCode.trim().toUpperCase();
  if (!userId || !/^[A-HJ-NP-Z2-9]{6}$/.test(normalizedCode)) return;
  io.in(`user:${userId}`).socketsLeave(normalizedCode);
}
