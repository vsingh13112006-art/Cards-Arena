CREATE TYPE "room_status" AS ENUM ('lobby', 'in_progress', 'finished');
--> statement-breakpoint
CREATE TABLE "game_rooms" (
  "code" varchar(6) PRIMARY KEY NOT NULL,
  "host_user_id" uuid NOT NULL,
  "status" "room_status" DEFAULT 'lobby' NOT NULL,
  "max_players" smallint DEFAULT 6 NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "game_rooms_code_format_check" CHECK ("code" ~ '^[A-HJ-NP-Z2-9]{6}$'),
  CONSTRAINT "game_rooms_capacity_check" CHECK ("max_players" BETWEEN 2 AND 6),
  CONSTRAINT "game_rooms_version_check" CHECK ("version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "room_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_code" varchar(6) NOT NULL REFERENCES "game_rooms"("code") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "seat" smallint NOT NULL,
  "joined_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "room_members_seat_check" CHECK ("seat" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "room_members_room_user_unique"
  ON "room_members" ("room_code", "user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "room_members_room_seat_unique"
  ON "room_members" ("room_code", "seat");
--> statement-breakpoint
CREATE INDEX "room_members_user_id_idx" ON "room_members" ("user_id");
