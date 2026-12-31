import type { SlidingWindowRateLimiter } from "./rate-limit.js";

export function createHandshakeGuard(
  allowedOrigins: readonly string[],
  limiter: SlidingWindowRateLimiter,
): (origin: string | undefined, remoteAddress: string) => string | null {
  const origins = new Set(allowedOrigins.map((value) => value.trim()).filter(Boolean));

  return (origin, remoteAddress) => {
    // Browsers send Origin on WebSocket handshakes. Reject unexpected origins;
    // clients that do not send Origin (for example native clients) still need
    // to pass the per-address handshake rate limit and token verification.
    if (origin !== undefined && !origins.has(origin)) {
      return "ORIGIN_NOT_ALLOWED";
    }

    const address = remoteAddress.trim();
    if (!address || !limiter.consume(`handshake:${address}`, 20, 60_000)) {
      return "HANDSHAKE_RATE_LIMITED";
    }

    return null;
  };
}
