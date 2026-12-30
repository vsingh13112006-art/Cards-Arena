import Fastify from "fastify";
import { Server } from "socket.io";
import { env } from "./env.js";

const app = Fastify({
  logger: {
    level: env.NODE_ENV === "production" ? "info" : "debug",
    redact: ["req.headers.authorization", "*.token", "*.access_token"],
  },
});

const httpServer = app.server;

const io = new Server(httpServer, {
  cors: {
    origin: env.webOrigins,
    methods: ["GET", "POST"],
  },
  transports: ["websocket", "polling"],
});

// Fail closed until the Supabase JWT verifier is wired in. Do not accept
// unauthenticated game sockets while the authentication adapter is absent.
io.use((_socket, next) => {
  next(new Error("AUTH_NOT_CONFIGURED"));
});

app.get("/healthz", async () => ({
  status: "ok",
  service: "cards-arena-server",
}));

app.get("/readyz", async (_request, reply) => {
  // Database and auth readiness checks will be added with their adapters.
  return reply.code(503).send({
    status: "not_ready",
    reason: "AUTH_AND_DATABASE_ADAPTERS_NOT_CONFIGURED",
  });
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
