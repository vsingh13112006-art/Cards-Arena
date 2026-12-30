import Fastify from "fastify";
import { Server } from "socket.io";
import { env } from "./env.js";
import { verifySupabaseAccessToken } from "./auth.js";

const app = Fastify({
  logger: {
    level: env.NODE_ENV === "production" ? "info" : "debug",
    redact: ["req.headers.authorization", "*.token", "*.access_token"],
  },
});

const io = new Server(app.server, {
  cors: {
    origin: env.webOrigins,
    methods: ["GET", "POST"],
  },
  transports: ["websocket", "polling"],
});

// Authenticate every socket before it can join a room or send game actions.
// Supabase validates the token; the client never supplies a trusted user ID.
io.use(async (socket, next) => {
  const authToken = socket.handshake.auth.accessToken;
  const authorization = socket.handshake.headers.authorization;
  const bearerToken =
    typeof authorization === "string" && authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;
  const accessToken =
    typeof authToken === "string" ? authToken : bearerToken;

  try {
    const user = await verifySupabaseAccessToken(accessToken ?? "", {
      url: env.SUPABASE_URL,
      publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    });
    socket.data.userId = user.id;
    next();
  } catch (error) {
    const code =
      error instanceof Error && error.message === "AUTH_SERVICE_UNAVAILABLE"
        ? "AUTH_SERVICE_UNAVAILABLE"
        : "UNAUTHENTICATED";
    next(new Error(code));
  }
});

app.get("/healthz", async () => ({
  status: "ok",
  service: "cards-arena-server",
}));

app.get("/readyz", async (_request, reply) => {
  const authConfigured = Boolean(
    env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY,
  );
  if (!authConfigured) {
    return reply.code(503).send({
      status: "not_ready",
      reason: "AUTH_NOT_CONFIGURED",
    });
  }

  return { status: "ready_for_auth", service: "cards-arena-server" };
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "Shutting down Cards Arena server");
  io.close();
  await app.close();
  process.exit(0);
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error, "Failed to start Cards Arena server");
  process.exit(1);
}
