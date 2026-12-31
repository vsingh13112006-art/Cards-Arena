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
import { createHandshakeGuard } from "./handshake-guard.js";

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

const handshakeGuard = createHandshakeGuard(env.webOrigins, new SlidingWindowRateLimiter());

io.use(async (socket, next) => {
  const originHeader = socket.handshake.headers.origin;
  const origin = typeof originHeader === "string"
    ? originHeader
    : originHeader === undefined
      ? undefined
      : "INVALID_ORIGIN_HEADER";
  const guardError = handshakeGuard(origin, socket.handshake.address);
  if (guardError) {
    next(new Error(guardError));
    return;
  }

  const authToken = socket.handshake.auth.accessToken;
  const header = socket.handshake.headers.authorization;
  const token = typeof authToken === "string"
    ? authToken
    : typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice(7)
      : "";
  try {
    const user = await verifySupabaseAccessToken(token, {
      url: env.SUPABASE_URL,
      publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    });
    socket.data.userId = user.id;
    next();
  } catch (error) {
    next(new Error(
      error instanceof Error && error.message === "AUTH_SERVICE_UNAVAILABLE"
        ? "AUTH_SERVICE_UNAVAILABLE"
        : "UNAUTHENTICATED",
    ));
  }
});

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

io.on("connection", (socket) => {
  const userId = socket.data.userId as string;
  void socket.join(`user:${userId}`);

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
      await socket.join(room.code);
      io.to(room.code).emit("room:updated", room);
      return room;
    });
  });

  socket.on("room:join", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.join(code, userId)
        : memoryRooms.join(code, userId, socket.id);
      await socket.join(room.code);
      io.to(room.code).emit("room:updated", room);
      return room;
    });
  });

  socket.on("room:leave", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.leave(code, userId)
        : memoryRooms.leave(code, userId);
      await socket.leave(code.trim().toUpperCase());
      io.to(code.trim().toUpperCase()).emit("room:updated", room);
      return { left: true, room };
    });
  });

  socket.on("room:get", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      const code = getPayloadString(payload, "code");
      const room = rooms
        ? await rooms.getForUser(code, userId)
        : memoryRooms.getForUser(code, userId);
      await socket.join(room.code);
      return room;
    });
  });


  async function broadcastGame(roomCode: string): Promise<void> {
    if (!games || !rooms) return;
    const room = await rooms.getForUser(roomCode, userId);
    for (const member of room.players) {
      const view = await games.get(roomCode, member.userId);
      io.to(`user:${member.userId}`).emit("game:updated", view);
    }
  }

  socket.on("game:start", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      if (!games) throw new GameSessionError("GAME_SERVICE_UNAVAILABLE");
      const code = getPayloadString(payload, "code").trim().toUpperCase();
      const view = await games.start(code, userId);
      await broadcastGame(code);
      return view;
    });
  });

  socket.on("game:get", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      if (!games) throw new GameSessionError("GAME_SERVICE_UNAVAILABLE");
      const code = getPayloadString(payload, "code").trim().toUpperCase();
      return games.get(code, userId);
    });
  });

  socket.on("game:action", (payload: unknown, callback?: unknown) => {
    void ack(callback, async () => {
      if (!games) throw new GameSessionError("GAME_SERVICE_UNAVAILABLE");
      if (!payload || typeof payload !== "object") throw new GameSessionError("INVALID_ACTION");
      const input = payload as Record<string, unknown>;
      const code = getPayloadString(payload, "code").trim().toUpperCase();
      const view = await games.act(code, userId, input.expectedVersion as number, input.idempotencyKey as string, input.action);
      await broadcastGame(code);
      return view;
    });
  });

  socket.on("disconnect", () => {
    if (rooms) return;
    for (const { code, room } of memoryRooms.leaveBySocket(socket.id)) {
      if (room) io.to(code).emit("room:updated", room);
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
