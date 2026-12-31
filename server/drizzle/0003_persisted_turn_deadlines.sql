ALTER TABLE "game_sessions"
  ADD COLUMN "turn_deadline_at" timestamptz;
--> statement-breakpoint
CREATE INDEX "game_sessions_turn_deadline_idx"
  ON "game_sessions" ("turn_deadline_at")
  WHERE "phase" = 'betting' AND "turn_deadline_at" IS NOT NULL;
