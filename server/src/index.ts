import Fastify from "fastify";
import { Server } from "socket.io";
import { Pool } from "pg";
import { env } from "./env.js";
import { verifySupabaseAccessToken } from "./auth.js";
import { RoomError, RoomManager } from "./room-manager.js";
import { DatabaseRoomRepository } from "./db/room-repository.js";
import { GameSessionError, GameSessionRepository } from "./game-session.js";
import { closeInOrder } from "./shutdown.js";
import { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createSocketRateLimitMiddleware } from "./socket-rate-limit.js";
import { createObservabilitySnapshot, isPoolUnderPressure } from "./observability.js";
import { createSocketAuthMiddleware } from "./socket-auth.js";
import { registerGameSocketHandlers } from "./socket-game-handlers.js";
import { joinSocketRoomIfMember, removeUserFromSocketRoom } from "./socket-room-membership.js";
import { broadcastRoomPresence } from "./room-presence.js";

if (env.NODE_ENV === "production" &&
    (!env.DATABASE_URL || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY)) {
  throw new Error("Production requires DATABASE_URL and Supabase authentication configuration");
}

const app = Fastify({
  logger: {
    level: env.NODE_ENV === "production" ? "info" : "debug",
    redact: ["req.headers.authorization", "*.token", "*.access_token"],
  },
});
const io = new Server(app.server, {
  cors: { origin: env.webOrigins, methods: ["GET", "POST"] },
  transports: ["websocket", "polling"],
  maxHttpBufferSize: 16 * 1024,
  pingTimeout: 20_000,
  pingInterval: 25_000,
});
const memoryRooms = new RoomManager();
const DATABASE_POOL_MAX = 10;
const pool = env.DATABASE_URL
  ? new Pool({
      connectionString: env.DATABASE_URL,
      max: DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: { rejectUnauthorized: true },
    })
  : null;
if (pool) {
  pool.on("error", (error) => {
    app.log.error({ err: error }, "Unexpected PostgreSQL pool client error");
  });
}

let lastPoolPressureLogAt = 0;
const observabilitySweep = setInterval(() => {
  if (!pool || !isPoolUnderPressure(pool, DATABASE_POOL_MAX)) return;
  const now = Date.now();
  if (now - lastPoolPressureLogAt < 60_000) return;
  lastPoolPressureLogAt = now;
  const metrics = createObservabilitySnapshot(
    pool,
    process.uptime(),
    process.memoryUsage(),
  );
  app.log.warn({ metrics }, "PostgreSQL pool is under pressure");
}, 15_000);
observabilitySweep.unref();

const rooms = pool ? new DatabaseRoomRepository(pool) : null;
const games = pool ? new GameSessionRepository(pool) : null;

io.use(createSocketAuthMiddleware({
  allowedOrigins: env.webOrigins,
  limiter: new SlidingWindowRateLimiter(),
  verifyToken: (token) => verifySupabaseAccessToken(token, {
    url: env.SUPABASE_URL,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
  }),
}));

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function ack<T>(callback: unknown, work: () => Promise<T>): Promise<void> {
  try {
    const data = await work();
    if (typeof callback === "function") {
      (callback as (result: Result<T>) => void)({ ok: true, data });
    }
  } catch (error) {
    if (typeof callback === "function") {
      const code = error instanceof RoomError || error instanceof GameSessionError
        ? error.code
        : error instanceof Error && /connect|timeout|terminat/i.test(error.message)
          ? "DATABASE_UNAVAILABLE"
          : "INTERNAL_ERROR";
      (callback as (result: Result<T>) => void)({ ok: false, error: code });
    }
  }
}

function getPayloadString(payload: unknown, key: string): string {
  if (typeof payload !== "object" || payload === null || !(key in payload)) {
    throw new RoomError(key === "code" ? "INVALID_ROOM_CODE" : "INVALID_PAYLOAD");
  }
  const value = (payload as Record<string, unknown>)[key];
  if (typeof value !== "string") {
    throw new RoomError(key === "code" ? "INVALID_ROOM_CODE" : "INVALID_PAYLOAD");
  }
  return value;
}

// Deadlines live in Postgres, not in process timers, so a restart does not
// reset a player's remaining time. The DB row lock arbitrates timeout/action races.
let timeoutSweepRunning = false;
async function sweepExpiredTurns(): Promise<void> {
  if (!games || timeoutSweepRunning) return;
  timeoutSweepRunning = true;
  try {
    const expired = await games.expireDueTurns(50);
    for (const room of expired) {
      for (const recipient of room.recipients) {
        io.to(`user:${recipient.userId}`).emit("game:updated", recipient.view);
      }
    }
  } catch (error) {
    app.log.error({ err: error }, "Turn timeout sweep failed");
  } finally {
    timeoutSweepRunning = false;
  }
}
const timeoutSweep = setInterval(() => void sweepExpiredTurns(), 1_000);
timeoutSweep.unref();
void sweepExpiredTurns();

const socketRateLimiter = new SlidingWindowRateLimiter();
async function publishPresence(room: import("./room-manager.js").PublicRoom): Promise<void> { await broadcastRoomPresence(io, room); }

io.on("connection", async (socket) => {
  const userId = socket.data.userId as string;
  await socket.join(`user:${userId}`);

  // Packet middleware runs before event handlers; limits are shared per user.
  socket.use(createSocketRateLimitMiddleware(
    userId,
    socketRateLimiter,
    (eventName) => app.log.warn({ userId, event: eventName }, "Socket event rate limit exceeded"),
  ));

  socket.on("room:create", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const maxPlayers = typeof payload === "object" && payload !== null && "maxPlayers" in payload
        ? Number((payload as { maxPlayers: unknown }).maxPlayers)
        : 6;
      const room = rooms
        ? await rooms.create(userId, maxPlayers)
        : memoryRooms.create(userId, socket.id, maxPlayers);
      await joinSocketRoomIfMember(socket, room.code, async () => {
        if (rooms) await rooms.getForUser(room.code, userId);
        else memoryRooms.getForUser(room.code, userId);
      });
      io.to(room.code).emit("room:updated", room);
      await publishPresence(room);
      return room;
    });
  });

  socket.on("room:join", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.join(code, userId)
        : memoryRooms.join(code, userId, socket.id);
      await joinSocketRoomIfMember(socket, room.code, async () => {
        if (rooms) await rooms.getForUser(room.code, userId);
        else memoryRooms.getForUser(room.code, userId);
      });
      io.to(room.code).emit("room:updated", room);
      await publishPresence(room);
      return room;
    });
  });

  socket.on("room:leave", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.leave(code, userId)
        : memoryRooms.leave(code, userId);
      const normalizedCode = code.trim().toUpperCase();
      removeUserFromSocketRoom(io, userId, normalizedCode);
      io.to(normalizedCode).emit("room:updated", room);
      if (room) await publishPresence(room);
      return { left: true, room };
    });
  });

  socket.on("room:get", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.getForUser(code, userId)
        : memoryRooms.getForUser(code, userId);
      await joinSocketRoomIfMember(socket, room.code, async () => {
        if (rooms) await rooms.getForUser(room.code, userId);
        else memoryRooms.getForUser(room.code, userId);
      });
      await publishPresence(room);
      return room;
    });
  });


  const subscribedRoomCodes = new Set<string>();
  socket.on("disconnecting", () => {
    for (const code of socket.rooms) if (/^[A-HJ-NP-Z2-9]{6}$/.test(code)) subscribedRoomCodes.add(code);
  });
  if (rooms && games) registerGameSocketHandlers(socket, { io, rooms, games, userId });
  socket.on("disconnect", () => {
    if (rooms) {
      for (const code of subscribedRoomCodes) {
        void rooms.getForUser(code, userId).then(publishPresence).catch((error) => {
          if (!(error instanceof RoomError && error.code === "NOT_ROOM_MEMBER")) app.log.warn({ err: error, roomCode: code }, "Could not publish room presence after disconnect");
        });
      }
      return;
    }
    for (const { code, room } of memoryRooms.leaveBySocket(socket.id)) {
      if (room) { io.to(code).emit("room:updated", room); void publishPresence(room); }
    }
  });
});

app.get("/healthz", async () => ({
  status: "ok",
  service: "cards-arena-server",
  uptimeSeconds: Math.floor(process.uptime()),
}));
app.get("/readyz", async (_request, reply) => {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return reply.code(503).send({ status: "not_ready", reason: "AUTH_NOT_CONFIGURED" });
  }
  if (!rooms || !pool) {
    return reply.code(503).send({ status: "not_ready", reason: "DATABASE_NOT_CONFIGURED" });
  }
  try {
    await pool.query("SELECT 1");
    return { status: "ready", service: "cards-arena-server", database: "connected" };
  } catch (error) {
    app.log.error({ err: error }, "Readiness database check failed");
    return reply.code(503).send({ status: "not_ready", reason: "DATABASE_UNAVAILABLE" });
  }
});

let shutdownPromise: Promise<void> | null = null;
function shutdown(signal: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    app.log.info({ signal }, "Shutting down Cards Arena server");
    clearInterval(timeoutSweep);
    clearInterval(observabilitySweep);
    try {
      await closeInOrder([
        () => new Promise<void>((resolve) => io.close(() => resolve())),
        () => app.close(),
        () => pool?.end() ?? Promise.resolve(),
      ]);
      app.log.info("Cards Arena server shutdown complete");
    } catch (error) {
      app.log.error({ err: error }, "Cards Arena server shutdown completed with errors");
      process.exitCode = 1;
    }
  })();
  return shutdownPromise;
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error, "Failed to start Cards Arena server");
  process.exit(1);
}
