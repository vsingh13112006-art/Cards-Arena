import type { Socket } from "socket.io";
import type { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createHandshakeGuard } from "./handshake-guard.js";

export interface SocketAuthOptions {
  allowedOrigins: readonly string[];
  limiter: SlidingWindowRateLimiter;
  verifyToken: (token: string) => Promise<{ id: string }>;
}

export function createSocketAuthMiddleware(options: SocketAuthOptions) {
  const guard = createHandshakeGuard(options.allowedOrigins, options.limiter);

  return async (socket: Socket, next: (error?: Error) => void): Promise<void> => {
    const originHeader = socket.handshake.headers.origin;
    const origin = typeof originHeader === "string"
      ? originHeader
      : originHeader === undefined
        ? undefined
        : "INVALID_ORIGIN_HEADER";
    const guardError = guard(origin, socket.handshake.address);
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
      const user = await options.verifyToken(token);
      socket.data.userId = user.id;
      next();
    } catch (error) {
      next(new Error(
        error instanceof Error && error.message === "AUTH_SERVICE_UNAVAILABLE"
          ? "AUTH_SERVICE_UNAVAILABLE"
          : "UNAUTHENTICATED",
      ));
    }
  };
}
