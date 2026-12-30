# Card Arena — Development Roadmap

## Delivery principles

- Work on feature branches; keep main stable.
- Preserve useful starter code and migrate incrementally.
- Do not add a dependency without checking compatibility, maintenance and necessity.
- Keep unresolved betting values configurable; do not silently turn assumptions into product rules.
- Do not claim a feature is complete until it is implemented and tested.
- No production deployment or merge to main without owner approval.

## Proposed configurable betting defaults (not final)

| Setting | Proposed default | Status |
|---|---:|---|
| Initial blind stake | 10 chips | Proposed |
| Seen stake | 20 chips | Proposed |
| Show cost | Current applicable stake | Proposed |
| Sideshow tie | Requesting player loses | Proposed |
| Match ending | Host-controlled | Proposed |

The implementation uses a room-level rules object. Provisional development-only raise limits are 10-chip minimum increments, 400-chip maximum blind stake, and 8 raises per round. Sideshow remains disabled until its cost is configured. See GAME_RULES.md and BETTING_STATE_MACHINE.md.

## Milestones

### 0. Repository and delivery foundation
- Establish automated CI for tests, TypeScript and production build.
- Document architecture, trust boundaries and deployment responsibilities.
- Record current starter limitations and baseline.
- Exit: CI runs on the development branch and baseline checks are green.

### 1. Game Engine Hardening
- Preserve and harden the existing pure game engine before adding network or database dependencies.
- Validate deck inputs, player counts, player identity, card values, and chip amounts at engine boundaries.
- Cover hand categories, tie-breakers, Ace edges, and 2–8 player dealing.
- Reject out-of-turn/invalid actions and prevent partial or negative chip accounting.
- Exit: engine invariants and deterministic tests pass independently of UI and transport.

### 2. Betting State Machine
- Model blind/seen state, turn ownership, betting lifecycle and legal actions as explicit transitions.
- Support configurable blind/seen stakes, raises, Pack, Show, Sideshow and timeout transitions.
- Reject stale versions, out-of-turn, invalid and unaffordable actions.
- Preserve chip conservation and exact-tie pot splitting.
- Keep unresolved raise limits, Sideshow cost/eligibility, Show eligibility and match-ending behaviour configurable.
- Exit: every legal and illegal transition is covered by deterministic tests and CI is green.

### 3. Multiplayer Backend
- Add a persistent Node.js + TypeScript backend with Fastify and authenticated Socket.IO.
- Integrate Supabase Auth and Neon PostgreSQL through Drizzle migrations.
- Implement users, rooms, memberships, matches, rounds, actions and append-only chip ledger.
- Make the server authoritative for shuffle, deal, private hands, turn order, betting and settlement.
- Send filtered per-player and spectator projections; never include unauthorized private card data in payloads.
- Add state versions, idempotency keys, reconnect grace periods and server-side timeouts.
- Exit: two or more real browser sessions can play a complete round without bots or client-trusted state.

### 4. Product UI
- Build landing/auth, dashboard, public lobby, room creation/join and waiting room.
- Build polished responsive game table, cards, betting panel and results.
- Add loading, empty, offline, reconnect and error states.
- Exit: complete core journey works on desktop and mobile web.

### 5. Social and progression
- Friends, invitations, private rooms, chat and emoji reactions.
- Spectator mode with strict private-card filtering.
- Profiles, match history, statistics and leaderboard.
- Exit: each feature has authorization, abuse controls and tests.

### 6. Security, QA and operations
- Test privacy boundaries, replay attacks, rate limits and reconnect races.
- Add Playwright journeys, accessibility checks and responsive regression coverage.
- Add monitoring, structured logs, health checks and graceful shutdown.
- Run load tests and measure action latency.
- Exit: documented release checklist passes.

### 7. Deployment and release
- Deploy the web app on Vercel.
- Deploy the persistent realtime server separately.
- Configure production secrets and database migrations safely.
- Verify production health, rollback procedure and privacy.
- Exit: owner-approved release is live.

## Current status

- Phase 0: foundation artifacts are present; CI has not yet been verified green.
- Phase 1: engine hardening changes and edge-case tests are present; CI verification remains pending.
- Phase 2: in progress — a configurable, versioned betting state machine and transition tests have been added. Full CI verification remains pending.
- Phase 3: queued — Multiplayer Backend.
- Current repository is still a local prototype, not an online multiplayer product.
