import assert from "node:assert/strict";
import test from "node:test";
import { parseServerEnv } from "./env.js";

const productionEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  WEB_ORIGINS: "https://cards-arena.example",
  DATABASE_URL: "postgresql://user:password@db.example:5432/cards_arena",
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
};

test("uses the local development origin by default", () => {
  const parsed = parseServerEnv({});
  assert.deepEqual(parsed.webOrigins, ["http://localhost:5173"]);
  assert.equal(parsed.PORT, 4000);
});

test("normalizes explicit origins and allows multiple development origins", () => {
  const parsed = parseServerEnv({
    NODE_ENV: "development",
    WEB_ORIGINS: " http://localhost:5173/ , https://preview.example ",
  });
  assert.deepEqual(parsed.webOrigins, [
    "http://localhost:5173",
    "https://preview.example",
  ]);
});

test("rejects malformed, wildcard and path-based origins", () => {
  for (const origin of [
    "not-a-url",
    "*",
    "https://*.example.com",
    "https://client.example/app",
    "https://client.example?next=/",
    "https://user:password@client.example",
  ]) {
    assert.throws(
      () => parseServerEnv({ WEB_ORIGINS: origin }),
      /WEB_ORIGINS/,
      `expected origin to be rejected: ${origin}`,
    );
  }
});

test("rejects empty and duplicate origin lists", () => {
  assert.throws(() => parseServerEnv({ WEB_ORIGINS: " , " }), /at least one origin/);
  assert.throws(
    () => parseServerEnv({ WEB_ORIGINS: "https://client.example,https://client.example/" }),
    /duplicate origins/,
  );
});

test("requires database and Supabase configuration in production", () => {
  assert.throws(
    () => parseServerEnv({ NODE_ENV: "production", WEB_ORIGINS: "https://client.example" }),
    /production requires database and Supabase credentials/,
  );
});

test("requires HTTPS origins and Supabase URL in production", () => {
  assert.throws(
    () => parseServerEnv({ ...productionEnv, WEB_ORIGINS: "http://client.example" }),
    /explicit safe origins/,
  );
  assert.throws(
    () => parseServerEnv({ ...productionEnv, SUPABASE_URL: "http://project.supabase.co" }),
    /SUPABASE_URL must use HTTPS/,
  );
});

test("accepts a complete production configuration", () => {
  const parsed = parseServerEnv(productionEnv);
  assert.deepEqual(parsed.webOrigins, ["https://cards-arena.example"]);
  assert.equal(parsed.DATABASE_URL, productionEnv.DATABASE_URL);
  assert.equal(parsed.SUPABASE_URL, productionEnv.SUPABASE_URL);
});
