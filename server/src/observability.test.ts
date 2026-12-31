import assert from "node:assert/strict";
import test from "node:test";
import {
  createObservabilitySnapshot,
  isPoolUnderPressure,
} from "./observability.js";

test("observability snapshot reports safe pool and process metrics", () => {
  const snapshot = createObservabilitySnapshot(
    { totalCount: 8, idleCount: 3, waitingCount: 2 },
    123.9,
    { rss: 900, heapUsed: 300, heapTotal: 500, external: 40 },
  );

  assert.deepEqual(snapshot, {
    uptimeSeconds: 123,
    memory: { rss: 900, heapUsed: 300, heapTotal: 500, external: 40 },
    databasePool: { total: 8, idle: 3, waiting: 2, checkedOut: 5 },
  });
});

test("snapshot handles an unconfigured database pool", () => {
  const snapshot = createObservabilitySnapshot(
    null,
    0,
    { rss: 1, heapUsed: 1, heapTotal: 1, external: 0 },
  );

  assert.deepEqual(snapshot.databasePool, {
    total: 0,
    idle: 0,
    waiting: 0,
    checkedOut: 0,
  });
});

test("snapshot clamps negative metrics to zero", () => {
  const snapshot = createObservabilitySnapshot(
    { totalCount: 2, idleCount: 4, waitingCount: 0 },
    -1,
    { rss: -1, heapUsed: -2, heapTotal: -3, external: -4 },
  );

  assert.equal(snapshot.uptimeSeconds, 0);
  assert.deepEqual(snapshot.memory, {
    rss: 0, heapUsed: 0, heapTotal: 0, external: 0,
  });
  assert.equal(snapshot.databasePool.checkedOut, 0);
});

test("pool pressure is detected for waiters or a full pool", () => {
  assert.equal(
    isPoolUnderPressure({ totalCount: 7, idleCount: 0, waitingCount: 1 }, 10),
    true,
  );
  assert.equal(
    isPoolUnderPressure({ totalCount: 10, idleCount: 2, waitingCount: 0 }, 10),
    true,
  );
  assert.equal(
    isPoolUnderPressure({ totalCount: 5, idleCount: 2, waitingCount: 0 }, 10),
    false,
  );
});
