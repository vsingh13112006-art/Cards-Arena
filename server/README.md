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


## Authoritative game events

- `game:start` — `{ code }`; host-only, starts a server-shuffled three-card round for all seated members.
- `game:get` — `{ code }`; returns a membership-checked, player-specific snapshot.
- `game:action` — `{ code, expectedVersion, idempotencyKey, action }`; the server validates the authenticated player's seat, state version, action schema, turn, balance and game rules.
- `game:updated` — emitted privately to each authenticated user channel with that user's filtered projection.

The server stores the complete private game state in PostgreSQL. A player's cards are returned only to that player until the round is complete; after settlement, hands are revealed to seated players. Clients must never submit card values, balances, winners, pot totals or turn ownership. Action receipts make retries idempotent, and the session row lock serializes concurrent actions.

The current round starts with 5,000 virtual chips per player. Betting defaults remain provisional as documented in `../docs/GAME_RULES.md`; no boot/ante is charged because that rule has not been confirmed.

Each turn has a persisted PostgreSQL deadline. The server sweeps expired turns every second, applies the configured timeout transition (currently provisional Pack after 30 seconds), and emits fresh private projections. The action transaction also checks the deadline, so a late click cannot bypass a timeout if the poller is delayed. Because the deadline is stored in the database, a process restart does not grant a fresh turn. The frontend displays the server-provided remaining time; the browser countdown is informational only.

Host-controlled match termination is intentionally not enabled yet: the owner has not confirmed what should happen to the pot and player contributions when a host ends an active round. No chips are silently discarded or refunded under an invented policy.
