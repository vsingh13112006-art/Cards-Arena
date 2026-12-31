import assert from "node:assert/strict";
import test from "node:test";
import { closeInOrder } from "./shutdown.js";

test("shutdown steps complete sequentially", async () => {
  const events: string[] = [];
  await closeInOrder([
    async () => { events.push("sockets"); },
    async () => { events.push("http"); },
    async () => { events.push("database"); },
  ]);
  assert.deepEqual(events, ["sockets", "http", "database"]);
});

test("shutdown continues after a failed step and reports failures", async () => {
  const events: string[] = [];
  await assert.rejects(
    closeInOrder([
      async () => { events.push("sockets"); throw new Error("socket close failed"); },
      async () => { events.push("http"); },
      async () => { events.push("database"); },
    ]),
    (error: unknown) => error instanceof AggregateError && error.errors.length === 1,
  );
  assert.deepEqual(events, ["sockets", "http", "database"]);
});
