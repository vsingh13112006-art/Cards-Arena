# Cards Arena realtime server

Fastify + Socket.IO server with Supabase token verification and Neon/PostgreSQL-backed room persistence.

## Room events

All requests require an authenticated socket and use an acknowledgement callback returning `{ ok: true, data }` or `{ ok: false, error }`.

- `room:create` — `{ maxPlayers?: number }` (2–6, default 6)
- `room:join` — `{ code: string }`
- `room:leave` — `{ code: string }`
- `room:get` — `{ code: string }`; membership required
- `room:updated` — broadcast after room changes

## Configuration

Copy `.env.example` to `.env` and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and a dedicated Neon `DATABASE_URL`. The bounded `pg` pool uses SSL. Never expose the database URL to the browser or commit it.

## Migration

From this directory:

```bash
npm install
npm run db:migrate
```

Run the migration only against the dedicated Cards Arena database. Do not point it at another game's database.

## Persistence and concurrency

When `DATABASE_URL` is configured, room operations use PostgreSQL. Create/join/leave run in transactions; join and leave lock the room row to serialize capacity and host-transfer changes. Unique indexes enforce one membership per user and one occupant per seat.

Without `DATABASE_URL`, the in-memory manager remains available for local development only. It loses state on restart and is not multi-instance safe. Production startup requires both database and Supabase configuration, and readiness checks the database.

Disconnects do not automatically delete persisted membership. A reconnecting member can restore their Socket.IO room subscription with `room:get`. Explicit `room:leave` removes persistent membership.
