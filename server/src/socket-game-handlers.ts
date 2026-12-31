import type { Server, Socket } from "socket.io";
import { GameSessionError, type GameSessionRepository, type PlayerGameView } from "./game-session.js";
import type { DatabaseRoomRepository } from "./db/room-repository.js";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Ack = (result: Result<unknown>) => void;

async function acknowledge<T>(callback: unknown, work: () => Promise<T>): Promise<void> {
  try {
    const data = await work();
    if (typeof callback === "function") (callback as Ack)({ ok: true, data });
  } catch (error) {
    const code = error instanceof GameSessionError
      ? error.code
      : error instanceof Error && /connect|timeout|terminat/i.test(error.message)
        ? "DATABASE_UNAVAILABLE"
        : "INTERNAL_ERROR";
    if (typeof callback === "function") (callback as Ack)({ ok: false, error: code });
  }
}

function roomCode(payload: unknown): string {
  if (!payload || typeof payload !== "object" || !("code" in payload) ||
      typeof (payload as { code: unknown }).code !== "string") {
    throw new GameSessionError("INVALID_ROOM_CODE");
  }
  return (payload as { code: string }).code.trim().toUpperCase();
}

export interface GameSocketDependencies {
  io: Server;
  rooms: DatabaseRoomRepository;
  games: GameSessionRepository;
  userId: string;
}

/** Registers the production game event handlers on an authenticated socket. */
export function registerGameSocketHandlers(socket: Socket, dependencies: GameSocketDependencies): void {
  const { io, rooms, games, userId } = dependencies;

  async function broadcastGame(code: string): Promise<void> {
    const room = await rooms.getForUser(code, userId);
    const views = await Promise.all(room.players.map(async (member) => ({
      userId: member.userId,
      view: await games.get(code, member.userId),
    })));
    for (const recipient of views) {
      io.to(`user:${recipient.userId}`).emit("game:updated", recipient.view);
    }
  }

  socket.on("game:start", (payload: unknown, callback?: unknown) => {
    void acknowledge(callback, async () => {
      const view = await games.start(roomCode(payload), userId);
      await broadcastGame(view.roomCode);
      return view;
    });
  });

  socket.on("game:get", (payload: unknown, callback?: unknown) => {
    void acknowledge(callback, async () => games.get(roomCode(payload), userId));
  });

  socket.on("game:action", (payload: unknown, callback?: unknown) => {
    void acknowledge(callback, async () => {
      if (!payload || typeof payload !== "object") throw new GameSessionError("INVALID_ACTION");
      const input = payload as Record<string, unknown>;
      const view = await games.act(
        roomCode(payload),
        userId,
        input.expectedVersion as number,
        input.idempotencyKey as string,
        input.action,
      );
      await broadcastGame(view.roomCode);
      return view;
    });
  });
}
