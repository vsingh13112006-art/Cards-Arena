import { eventRateLimit, SlidingWindowRateLimiter } from "./rate-limit.js";

type SocketPacket = unknown[];
type AckResult = { ok: false; error: "RATE_LIMITED" };
type AckCallback = (result: AckResult) => void;
export type SocketPacketNext = (error?: Error) => void;
export type SocketPacketMiddleware = (packet: SocketPacket, next: SocketPacketNext) => void;

/**
 * Enforces per-user event limits. When an event is rejected, acknowledge it
 * using the same envelope as normal handlers before stopping packet dispatch.
 */
export function createSocketRateLimitMiddleware(
  userId: string,
  limiter: SlidingWindowRateLimiter,
  onLimit: (eventName: string) => void = () => undefined,
): SocketPacketMiddleware {
  return (packet, next) => {
    const [event] = packet;
    const eventName = typeof event === "string" ? event : "invalid:event";
    const policy = eventRateLimit(eventName);
    if (limiter.consume(userId + ":" + eventName, policy.limit, policy.windowMs)) {
      next();
      return;
    }

    const callback = packet[packet.length - 1];
    if (typeof callback === "function") {
      (callback as AckCallback)({ ok: false, error: "RATE_LIMITED" });
    }
    onLimit(eventName);
    next(new Error("RATE_LIMITED"));
  };
}
