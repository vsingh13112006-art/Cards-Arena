import type { Server } from "socket.io";
import type { PublicRoom } from "./room-manager.js";

export interface RoomPresence {
  roomCode: string;
  onlineUserIds: string[];
}

/**
 * Presence is derived from authenticated user rooms, not client-supplied state.
 * Multiple tabs/devices count as one online player. Socket.IO's adapter provides
 * cross-socket visibility; a distributed adapter is required for multi-node
 * deployments.
 */
export async function getRoomPresence(io: Server, room: PublicRoom): Promise<RoomPresence> {
  const online = await Promise.all(room.players.map(async ({ userId }) => {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    return sockets.length > 0 ? userId : null;
  }));
  return {
    roomCode: room.code,
    onlineUserIds: online.filter((userId): userId is string => userId !== null),
  };
}

export async function broadcastRoomPresence(io: Server, room: PublicRoom): Promise<void> {
  const presence = await getRoomPresence(io, room);
  io.to(room.code).emit("room:presence", presence);
}
