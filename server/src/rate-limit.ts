export class SlidingWindowRateLimiter {
  private readonly events = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  consume(key: string, limit: number, windowMs: number): boolean {
    if (!key || !Number.isSafeInteger(limit) || limit < 1 ||
        !Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new Error("INVALID_RATE_LIMIT_CONFIGURATION");
    }

    const current = this.now();
    const cutoff = current - windowMs;
    const recent = (this.events.get(key) ?? []).filter((timestamp) => timestamp > cutoff);

    if (recent.length >= limit) {
      this.events.set(key, recent);
      return false;
    }

    recent.push(current);
    this.events.set(key, recent);

    // Bound memory if a large number of distinct keys are seen.
    if (this.events.size > 10_000) {
      for (const [storedKey, timestamps] of this.events) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= current - 60_000) {
          this.events.delete(storedKey);
        }
        if (this.events.size <= 8_000) break;
      }
    }
    return true;
  }
}

export function eventRateLimit(event: string): { limit: number; windowMs: number } {
  if (event === "room:create") return { limit: 5, windowMs: 60_000 };
  if (event === "room:join") return { limit: 10, windowMs: 60_000 };
  if (event === "game:action") return { limit: 30, windowMs: 10_000 };
  return { limit: 100, windowMs: 10_000 };
}
