import assert from "node:assert/strict";
import test from "node:test";
import { eventRateLimit, SlidingWindowRateLimiter } from "./rate-limit.js";

test("sliding window permits up to the limit and rejects excess events", () => {
  let now = 1_000;
  const limiter = new SlidingWindowRateLimiter(() => now);
  assert.equal(limiter.consume("user-a:game:action", 2, 1_000), true);
  assert.equal(limiter.consume("user-a:game:action", 2, 1_000), true);
  assert.equal(limiter.consume("user-a:game:action", 2, 1_000), false);
  now += 1_001;
  assert.equal(limiter.consume("user-a:game:action", 2, 1_000), true);
});

test("rate limits are isolated by user and event", () => {
  const limiter = new SlidingWindowRateLimiter(() => 5_000);
  assert.equal(limiter.consume("user-a:room:create", 1, 60_000), true);
  assert.equal(limiter.consume("user-a:room:create", 1, 60_000), false);
  assert.equal(limiter.consume("user-b:room:create", 1, 60_000), true);
  assert.equal(limiter.consume("user-a:game:get", 1, 60_000), true);
});

test("invalid rate limit configuration is rejected", () => {
  const limiter = new SlidingWindowRateLimiter();
  assert.throws(() => limiter.consume("x", 0, 1), /INVALID_RATE_LIMIT_CONFIGURATION/);
  assert.throws(() => limiter.consume("", 1, 1), /INVALID_RATE_LIMIT_CONFIGURATION/);
});

test("sensitive events receive tighter rate limits", () => {
  assert.deepEqual(eventRateLimit("room:create"), { limit: 5, windowMs: 60_000 });
  assert.deepEqual(eventRateLimit("room:join"), { limit: 10, windowMs: 60_000 });
  assert.deepEqual(eventRateLimit("game:action"), { limit: 30, windowMs: 10_000 });
});
