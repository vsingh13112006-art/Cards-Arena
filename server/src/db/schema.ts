import {
  check,
  integer,
  jsonb,
  pgEnum,
  primaryKey,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const roomStatus = pgEnum("room_status", [
  "lobby",
  "in_progress",
  "finished",
]);

/**
 * Supabase remains the identity provider. User IDs are stored as UUIDs but
 * deliberately have no FK to auth.users because that table lives elsewhere.
 */
export const gameRooms = pgTable(
  "game_rooms",
  {
    code: varchar("code", { length: 6 }).primaryKey(),
    hostUserId: uuid("host_user_id").notNull(),
    status: roomStatus("status").notNull().default("lobby"),
    maxPlayers: smallint("max_players").notNull().default(6),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("game_rooms_code_format_check", sql`${table.code} ~ '^[A-HJ-NP-Z2-9]{6}$'`),
    check("game_rooms_capacity_check", sql`${table.maxPlayers} BETWEEN 2 AND 6`),
    check("game_rooms_version_check", sql`${table.version} >= 1`),
  ],
);

export const roomMembers = pgTable(
  "room_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomCode: varchar("room_code", { length: 6 })
      .notNull()
      .references(() => gameRooms.code, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    seat: smallint("seat").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("room_members_room_user_unique").on(table.roomCode, table.userId),
    uniqueIndex("room_members_room_seat_unique").on(table.roomCode, table.seat),
    check("room_members_seat_check", sql`${table.seat} BETWEEN 0 AND 5`),
  ],
);


export const gameSessions = pgTable(
  "game_sessions",
  {
    roomCode: varchar("room_code", { length: 6 }).primaryKey()
      .references(() => gameRooms.code, { onDelete: "cascade" }),
    phase: varchar("phase", { length: 16 }).notNull(),
    version: integer("version").notNull().default(0),
    state: jsonb("state").$type<Record<string, unknown>>().notNull(),
    turnDeadlineAt: timestamp("turn_deadline_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("game_sessions_phase_check", sql`${table.phase} IN ('betting', 'complete')`),
    check("game_sessions_version_check", sql`${table.version} >= 0`),
  ],
);

export const gameActionReceipts = pgTable(
  "game_action_receipts",
  {
    roomCode: varchar("room_code", { length: 6 }).notNull()
      .references(() => gameSessions.roomCode, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    action: jsonb("action").$type<Record<string, unknown>>().notNull(),
    projection: jsonb("projection").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomCode, table.userId, table.idempotencyKey] }),
    check("game_action_receipts_key_check", sql`length(${table.idempotencyKey}) BETWEEN 16 AND 128`),
  ],
);

export type GameSessionRow = typeof gameSessions.$inferSelect;
export type GameActionReceiptRow = typeof gameActionReceipts.$inferSelect;

export type GameRoomRow = typeof gameRooms.$inferSelect;
export type NewGameRoomRow = typeof gameRooms.$inferInsert;
export type RoomMemberRow = typeof roomMembers.$inferSelect;
