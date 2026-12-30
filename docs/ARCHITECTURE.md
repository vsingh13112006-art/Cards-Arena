# Card Arena — Architecture

## Product constraints

- Online multiplayer only; no bots in the initial release.
- 2–8 human players per table.
- Standard 52-card deck, exactly three cards per player.
- 5,000 starting virtual chips; chips are non-redeemable.
- Responsive web and mobile web.
- Private cards are visible only to their owner until an authorized reveal.
- Spectators receive public state only.
- No deposits, withdrawals, cash prizes or redeemable chips.

## System overview

```text
Browser (React + TypeScript + Vite)
  ├── Supabase Auth (identity and session)
  ├── REST API (room discovery, profiles, history)
  └── Socket.IO client (live room/game events)
            |
            v
Persistent Node.js + TypeScript server (Fastify + Socket.IO)
  ├── Authentication and room authorization
  ├── Authoritative game state and action validation
  ├── Server-side shuffle, deal and hand evaluation
  ├── Turn deadlines, reconnect handling and idempotency
  └── Database services (Drizzle)
            |
            v
PostgreSQL (Neon)
  ├── Users and social graph
  ├── Rooms, matches, rounds and actions
  ├── Private player hands (server-only access)
  └── Append-only chip transaction ledger
```

The Vercel project hosts the web frontend. The persistent Socket.IO server must run on a WebSocket-capable Node.js host; it must not depend on a short-lived serverless function for persistent game connections.

## Responsibilities and trust boundaries

### Web client
- Renders the state received from the server.
- Sends player intents, never authoritative balances, cards, winners or turn changes.
- Stores only the authenticated session and non-sensitive UI preferences.
- Never receives another player's private cards before a valid reveal.

### Game server
- Is the single source of truth for every live game.
- Generates and shuffles decks using Node.js cryptographic randomness.
- Deals cards and evaluates hands server-side.
- Validates identity, room membership, turn ownership, action legality, state version and idempotency key.
- Creates separate player-specific and spectator-safe state projections.
- Settles the pot atomically and exactly once.

### Database
- Stores durable user, room, match, round, action and chip-ledger records.
- Uses database transactions for chip debits and payouts.
- Keeps private card records inaccessible to ordinary client queries.
- Treats the chip ledger as append-only from the application perspective.

## Initial technology choices

| Concern | Choice |
|---|---|
| Web | React, TypeScript, Vite |
| Client state | Start with React state; introduce Zustand only when shared state complexity warrants it |
| API | Fastify |
| Realtime | Socket.IO |
| Authentication | Supabase Auth |
| Database | Neon PostgreSQL |
| ORM and migrations | Drizzle ORM |
| Runtime validation | Zod |
| Tests | Vitest, then Playwright |
| Frontend hosting | Vercel |
| Game server | Persistent Node.js host |
| Monitoring | Sentry after server deployment |

Redis is not part of the first implementation. Add it only when multiple game-server instances or measured coordination needs justify it.

## Target monorepo layout

```text
apps/
  web/                 # Vite client
  server/              # Fastify + Socket.IO
packages/
  game-engine/         # Pure deterministic game rules
  shared-types/        # Shared event and domain types
  validation/          # Zod schemas
  game-config/         # Explicit room rule configuration
database/
  migrations/
docs/
  ARCHITECTURE.md
  GAME_RULES.md
  SECURITY.md
  DEVELOPMENT_ROADMAP.md
```

Migration will be incremental. Existing tested game logic is to be extracted and reused, not discarded in a rewrite.

## Reliability and performance

- Every accepted action carries a state version and idempotency key.
- Server deadlines are authoritative; client timers are display-only.
- Reconnects restore a filtered state snapshot and do not reset the turn deadline.
- Chip settlement is transactional and idempotent.
- Target action processing is under 100 ms and acknowledgement under 200 ms on a healthy network; these are measured goals, not guarantees.
- Logs must not contain private card values, auth tokens or secrets.
