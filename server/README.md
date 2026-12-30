# Cards Arena realtime server

Includes Supabase-authenticated Socket.IO connections and the initial Neon/PostgreSQL persistence schema.

## Current room events

All requests require an authenticated socket and use an acknowledgement callback returning `{ ok: true, data }` or `{ ok: false, error }`.

- `room:create` — `{ maxPlayers?: number }` (2–6, default 6)
- `room:join` — `{ code: string }`
- `room:leave` — `{ code: string }`
- `room:get` — `{ code: string }`; membership required
- `room:updated` — broadcast to room members after changes

The current Socket.IO lobby is still in-memory. The database schema and migration are prepared, but the lobby is not yet switched to database-backed operations.

## Database model

- `game_rooms`: room code, Supabase host user ID, lifecycle status, capacity and optimistic version.
- `room_members`: room membership, seat and join timestamp.
- Unique constraints prevent duplicate users or duplicate seats within a room.
- Deleting a room cascades to its memberships.
- Supabase owns authentication; Neon stores only the verified UUID and does not duplicate credentials.

## Local development

From this directory:

```bash
npm install
cp .env.example .env
npm run dev
```

Set `DATABASE_URL` to a dedicated Cards Arena Neon database before running migrations:

```bash
npm run db:migrate
```

Never commit `.env` or expose the database URL to the browser. Use a pooled Neon connection string for the persistent Node server.

## Security boundary and current limitation

The server validates access tokens with Supabase before accepting sockets. It does not trust client-supplied user IDs, cards, balances, winners, or turn ownership.

Room state remains in-memory until the database repository is wired into the Socket.IO handlers. It is currently lost on restart and is not multi-instance safe. Do not enable public multiplayer gameplay on this intermediate build.
