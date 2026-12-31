import assert from "node:assert/strict";
import test from "node:test";
import { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createHandshakeGuard } from "./handshake-guard.js";

test("accepts configured browser origins and origin-less native clients", () => {
  const guard = createHandshakeGuard(
    ["https://cards-arena-henna.vercel.app", "http://localhost:5173"],
    new SlidingWindowRateLimiter(() => 1_000),
  );

  assert.equal(guard("https://cards-arena-henna.vercel.app", "192.0.2.1"), null);
  assert.equal(guard("http://localhost:5173", "192.0.2.2"), null);
  assert.equal(guard(undefined, "192.0.2.3"), null);
});

test("rejects unlisted origins before authentication", () => {
  const guard = createHandshakeGuard(
    ["https://cards-arena-henna.vercel.app"],
    new SlidingWindowRateLimiter(() => 1_000),
  );

  assert.equal(guard("https://attacker.example", "192.0.2.1"), "ORIGIN_NOT_ALLOWED");
  assert.equal(guard("null", "192.0.2.1"), "ORIGIN_NOT_ALLOWED");
});

test("limits repeated handshakes from one remote address", () => {
  let now = 1_000;
  const guard = createHandshakeGuard(
    ["https://cards-arena-henna.vercel.app"],
    new SlidingWindowRateLimiter(() => now),
  );

  for (let index = 0; index < 20; index += 1) {
    assert.equal(guard("https://cards-arena-henna.vercel.app", "192.0.2.1"), null);
  }
  assert.equal(
    guard("https://cards-arena-henna.vercel.app", "192.0.2.1"),
    "HANDSHAKE_RATE_LIMITED",
  );
  assert.equal(guard("https://cards-arena-henna.vercel.app", "192.0.2.2"), null);

  now += 60_001;
  assert.equal(guard("https://cards-arena-henna.vercel.app", "192.0.2.1"), null);
});

test("rejects an empty remote address", () => {
  const guard = createHandshakeGuard([], new SlidingWindowRateLimiter());
  assert.equal(guard(undefined, " "), "HANDSHAKE_RATE_LIMITED");
});
