import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createSocketAuthMiddleware } from "./socket-auth.js";

const allowedOrigin = "https://cards-arena.example";

function waitForSocketEvent<T extends unknown[]>(
  socket: ClientSocket,
  event: string,
): Promise<T> {
  return new Promise((resolve) => {
    socket.once(event, (...args: T) => resolve(args));
  });
}

async function createHarness() {
  const httpServer = createServer();
  const io = new Server(httpServer, { transports: ["websocket"] });
  io.use(createSocketAuthMiddleware({
    allowedOrigins: [allowedOrigin],
    limiter: new SlidingWindowRateLimiter(),
    verifyToken: async (token) => {
      if (token !== "valid-test-token") throw new Error("UNAUTHENTICATED");
      return { id: "user-123" };
    },
  }));
  io.on("connection", (socket) => {
    socket.on("test:identity", (callback: (value: unknown) => void) => {
      callback({ userId: socket.data.userId });
    });
  });
  httpServer.listen(0, "127.0.0.1");
  await once(httpServer, "listening");
  const address = httpServer.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    async close() {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}

function connect(url: string, token: string, origin?: string): ClientSocket {
  return createClient(url, {
    transports: ["websocket"],
    reconnection: false,
    timeout: 2_000,
    auth: { accessToken: token },
    ...(origin ? { extraHeaders: { Origin: origin } } : {}),
  });
}

test("real Socket.IO handshake authenticates and exposes only verified user identity", async () => {
  const harness = await createHarness();
  const client = connect(harness.url, "valid-test-token", allowedOrigin);
  try {
    await waitForSocketEvent(client, "connect");
    const identity = await new Promise<{ userId: string }>((resolve, reject) => {
      client.timeout(1_000).emit("test:identity", (error: Error | null, response: { userId: string }) => {
        if (error) reject(error);
        else resolve(response);
      });
    });
    assert.deepEqual(identity, { userId: "user-123" });
  } finally {
    client.disconnect();
    await harness.close();
  }
});

test("real Socket.IO handshake rejects an unlisted browser origin", async () => {
  const harness = await createHarness();
  const client = connect(harness.url, "valid-test-token", "https://attacker.example");
  try {
    const [error] = await waitForSocketEvent<[Error]>(client, "connect_error");
    assert.match(error.message, /ORIGIN_NOT_ALLOWED/);
  } finally {
    client.disconnect();
    await harness.close();
  }
});

test("real Socket.IO handshake rejects an invalid access token", async () => {
  const harness = await createHarness();
  const client = connect(harness.url, "invalid-test-token", allowedOrigin);
  try {
    const [error] = await waitForSocketEvent<[Error]>(client, "connect_error");
    assert.match(error.message, /UNAUTHENTICATED/);
  } finally {
    client.disconnect();
    await harness.close();
  }
});

test("origin-less native-style clients still require a valid access token", async () => {
  const harness = await createHarness();
  const client = connect(harness.url, "valid-test-token");
  try {
    await waitForSocketEvent(client, "connect");
    assert.equal(client.connected, true);
  } finally {
    client.disconnect();
    await harness.close();
  }
});
