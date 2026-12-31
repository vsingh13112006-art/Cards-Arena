import assert from "node:assert/strict";
import test from "node:test";
import { SlidingWindowRateLimiter } from "./rate-limit.js";
import { createSocketRateLimitMiddleware } from "./socket-rate-limit.js";

test("allows events within policy and continues packet dispatch", () => {
  const middleware = createSocketRateLimitMiddleware("user-a", new SlidingWindowRateLimiter());
  let continued = false;
  middleware(["game:get", {}, () => undefined], (error) => {
    assert.equal(error, undefined);
    continued = true;
  });
  assert.equal(continued, true);
});

test("acknowledges rate-limited events and prevents handler dispatch", () => {
  let now = 10_000;
  const limiter = new SlidingWindowRateLimiter(() => now);
  const middleware = createSocketRateLimitMiddleware("user-a", limiter);
  let acknowledgement: unknown;
  let middlewareError: Error | undefined;
  let dispatched = false;
  const packet = ["room:create", {}, (result: unknown) => { acknowledgement = result; }];
  for (let index = 0; index < 5; index += 1) {
    middleware(packet, (error) => { middlewareError = error; });
    acknowledgement = undefined;
    middlewareError = undefined;
  }
  middleware(packet, (error) => { middlewareError = error; dispatched = !error; });
  assert.deepEqual(acknowledgement, { ok: false, error: "RATE_LIMITED" });
  assert.equal(middlewareError?.message, "RATE_LIMITED");
  assert.equal(dispatched, false);
  now += 60_001;
  middleware(packet, (error) => { assert.equal(error, undefined); });
});

test("shares limits across sockets belonging to the same user", () => {
  const limiter = new SlidingWindowRateLimiter(() => 1_000);
  const firstSocket = createSocketRateLimitMiddleware("user-a", limiter);
  const secondSocket = createSocketRateLimitMiddleware("user-a", limiter);
  for (let index = 0; index < 5; index += 1) firstSocket(["room:create"], () => undefined);
  let acknowledgement: unknown;
  secondSocket(["room:create", (result: unknown) => { acknowledgement = result; }], (error) => {
    assert.equal(error?.message, "RATE_LIMITED");
  });
  assert.deepEqual(acknowledgement, { ok: false, error: "RATE_LIMITED" });
});
