# Cards Arena realtime server

Fastify + Socket.IO server with Supabase token verification and Neon/PostgreSQL-backed room persistence.

## Room events

All requests require an authenticated socket and use an acknowledgement callback returning `{ ok: true, data }` or `{ ok: false, error }`.

- `room:create` — `{ maxPlayers?: number }` (2–6, default 6)
- `room:join` — `{ code: string }`
- `room:leave` — `{ code: string }`
- `room:get` — `{ code: string }`; membership required
- `room:updated` — broadcast after room changes
- `room:presence` — `{ roomCode, onlineUserIds }`; server-derived live connection status for current room members.

Room presence is derived from authenticated Socket.IO user channels, never from client claims. Multiple tabs/devices for one account count as one online player; a user is online while at least one authenticated socket remains connected. Presence is refreshed after room create/join/recovery and after a member's socket disconnects. The default in-memory Socket.IO adapter provides cross-socket visibility only within one server process; multi-instance deployments require a shared Socket.IO adapter before presence can be treated as cluster-wide.

## Configuration

Copy `.env.example` to `.env` and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and a dedicated Neon `DATABASE_URL`. The bounded `pg` pool uses SSL. Never expose the database URL to the browser or commit it.

Startup validates the complete origin list before opening the server: each entry must be an explicit HTTP(S) origin (no wildcard, credentials, path, query, or fragment), and duplicate origins are rejected. Trailing slashes are normalized. Production requires at least one HTTPS web origin, an HTTPS Supabase URL, a publishable key, and a database URL; an incomplete or insecure production configuration fails startup instead of silently running with weakened settings. Keep preview and production origins explicitly listed in `WEB_ORIGINS`.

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

Disconnects do not automatically delete persisted membership. The client keeps the room code in session storage and reconnects indefinitely with bounded backoff; after a successful handshake it restores membership through `room:get`, then fetches the player-specific game snapshot through `game:get`. A timeout or transient database failure does not erase the saved room code. Only authoritative `ROOM_NOT_FOUND` or `NOT_ROOM_MEMBER` responses clear it. Acknowledgement requests time out after 10 seconds, stale recovery responses are ignored, and older game versions cannot overwrite newer snapshots. Explicit `room:leave` removes persistent membership; the client only clears its saved room code after the server confirms the leave. `room:get` takes a PostgreSQL share lock while checking membership so a concurrent leave/delete cannot race with a stale recovery snapshot.


## Authoritative game events

- `game:start` — `{ code }`; host-only, starts a server-shuffled three-card round for all seated members.
- `game:get` — `{ code }`; returns a membership-checked, player-specific snapshot.
- `game:action` — `{ code, expectedVersion, idempotencyKey, action }`; the server validates the authenticated player's seat, state version, action schema, turn, balance and game rules.
- `game:updated` — emitted privately to each authenticated user channel with that user's filtered projection.

The server stores the complete private game state in PostgreSQL. A player's cards are returned only to that player until the round is complete; after settlement, hands are revealed to seated players. Clients must never submit card values, balances, winners, pot totals or turn ownership. Action receipts make retries idempotent, and the session row lock serializes concurrent actions.

The current round starts with 5,000 virtual chips per player. Betting defaults remain provisional as documented in `../docs/GAME_RULES.md`; no boot/ante is charged because that rule has not been confirmed.

Each turn has a persisted PostgreSQL deadline. The server sweeps expired turns every second, applies the configured timeout transition (currently provisional Pack after 30 seconds), and emits fresh private projections. The action transaction also checks the deadline, so a late click cannot bypass a timeout if the poller is delayed. Because the deadline is stored in the database, a process restart does not grant a fresh turn. The frontend displays the server-provided remaining time; the browser countdown is informational only.

Host-controlled match termination is intentionally not enabled yet: the owner has not confirmed what should happen to the pot and player contributions when a host ends an active round. No chips are silently discarded or refunded under an invented policy.

## Operations and shutdown

- `GET /healthz` is a liveness endpoint. It confirms the process is running and reports process uptime; it does not depend on PostgreSQL, so an orchestrator can distinguish a live process from a ready service.
- `GET /readyz` is a readiness endpoint. It returns HTTP 503 until Supabase configuration and the PostgreSQL pool are configured and a live `SELECT 1` succeeds. Database failures are logged server-side while the response exposes only a stable reason code.
- Fastify's structured Pino logger is enabled. Authorization headers and token-shaped fields are redacted; do not log credentials, private cards, or raw auth payloads.
- SIGINT/SIGTERM trigger one idempotent shutdown sequence: stop the turn-timeout scheduler, close Socket.IO connections, close Fastify, then end the PostgreSQL pool. Every cleanup step is attempted even if an earlier step fails; shutdown errors are logged and set a non-zero process exit code.
- The server uses a bounded PostgreSQL pool (10 connections, 5-second connection timeout). Keep readiness probes separate from liveness probes so a temporary database outage does not cause unnecessary process restarts.
- Unexpected idle-client errors emitted by the PostgreSQL pool are logged as structured server errors. A lightweight 15-second observer checks pool pressure and emits a warning at most once per minute while the pool is saturated or requests are waiting. The warning includes only aggregate pool counts, process uptime, and Node.js memory counters; it never includes credentials, SQL parameters, player identifiers, or game state. The observer is stopped during graceful shutdown.

## Runtime observability

The server exposes no detailed operational metrics publicly. Pool and process measurements are written to structured logs only when the database pool is under pressure. Pool counts include total, idle, waiting, and derived checked-out connections; process measurements include uptime, RSS, heap, and external memory. These are diagnostic signals, not a metrics endpoint or a capacity guarantee.

## Concurrency smoke test

The PostgreSQL integration suite includes a bounded database concurrency smoke test: 16 independent rooms share an 8-connection pool while the test starts rooms, fetches 32 player-specific snapshots, and commits 16 concurrent actions. It reports elapsed time for trend visibility but deliberately avoids a hard latency threshold, which would be unstable on shared CI runners. This validates repository/database concurrency, not end-to-end Socket.IO throughput or a production capacity limit.

Run it with the normal server test command and `CARDS_ARENA_TEST_DATABASE_URL` configured. Use a dedicated disposable test database; the suite creates and drops an isolated schema.

## Socket handshake protection

- Browser WebSocket handshakes are accepted only when the `Origin` header exactly matches one of the comma-separated `WEB_ORIGINS` entries. Unexpected and malformed origin headers are rejected before Supabase token verification. Origin-less native clients are still required to pass token verification.
- Handshakes are limited to 60 per minute per remote address, before Supabase Auth is called. This is a process-local abuse-control layer, not identity authentication. Behind a reverse proxy or shared NAT, the observed remote address may be shared by many users; tune the threshold for the hosting topology and do not trust forwarded IP headers unless the proxy chain is explicitly configured and trusted.

## Socket abuse controls

- Authenticated inbound socket events pass through per-user sliding-window limits before any event handler runs. Defaults: room creation 5/minute, room joining 10/minute, game actions 30/10 seconds, and other events 100/10 seconds.
- Limits are shared across a user's active sockets within one server process. They are intentionally process-local; multi-instance deployments need a shared limiter (for example Redis) before horizontal scaling.
- Socket payloads are capped at 16 KiB. Oversized packets are rejected by Socket.IO before application handlers.
- A rejected event receives a Socket.IO middleware error with code `RATE_LIMITED`; clients should surface a calm retry message rather than retrying in a tight loop.
- The in-memory limiter caps tracked keys at 10,000 and fails closed for new keys when the cap is reached and no expired entries can be pruned. This is a per-process safeguard, not a substitute for edge-level connection and IP limits.

## Socket.IO integration tests

The server test suite includes real Socket.IO client/server handshake tests using the
development-only `socket.io-client` dependency. These exercise the same extracted
authentication middleware used by the production server and verify:

- successful token verification and assignment of the verified user ID;
- rejection of browser origins outside the configured allowlist;
- rejection of invalid access tokens;
- origin-less native-style connections still requiring token authentication.

Run them with `npm test` from the `server` directory. The tests bind to an ephemeral
loopback port and do not require Supabase credentials or an external network service.
