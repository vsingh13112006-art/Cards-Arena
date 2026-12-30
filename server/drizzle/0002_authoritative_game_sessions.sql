CREATE TABLE "game_sessions" (
  "room_code" varchar(6) PRIMARY KEY NOT NULL REFERENCES "game_rooms"("code") ON DELETE CASCADE,
  "phase" varchar(16) NOT NULL,
  "version" integer NOT NULL DEFAULT 0,
  "state" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "game_sessions_phase_check" CHECK ("phase" IN ('betting', 'complete')),
  CONSTRAINT "game_sessions_version_check" CHECK ("version" >= 0),
  CONSTRAINT "game_sessions_state_object_check" CHECK (jsonb_typeof("state") = 'object')
);
--> statement-breakpoint
CREATE TABLE "game_action_receipts" (
  "room_code" varchar(6) NOT NULL REFERENCES "game_sessions"("room_code") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "idempotency_key" varchar(128) NOT NULL,
  "action" jsonb NOT NULL,
  "projection" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("room_code", "user_id", "idempotency_key"),
  CONSTRAINT "game_action_receipts_key_check" CHECK (length("idempotency_key") BETWEEN 16 AND 128),
  CONSTRAINT "game_action_receipts_action_object_check" CHECK (jsonb_typeof("action") = 'object'),
  CONSTRAINT "game_action_receipts_projection_object_check" CHECK (jsonb_typeof("projection") = 'object')
);
--> statement-breakpoint
CREATE INDEX "game_action_receipts_created_at_idx" ON "game_action_receipts" ("created_at");
