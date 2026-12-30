# Card Arena — Development Roadmap

## Delivery principles

- Work on feature branches; keep `main` stable.
- Preserve useful starter code and migrate incrementally.
- Do not add a dependency without checking compatibility, maintenance and necessity.
- Keep unresolved betting values configurable; do not silently turn assumptions into product rules.
- Do not claim a feature is complete until it is implemented and tested.
- No production deployment or merge to `main` without owner approval.

## Proposed configurable betting defaults (not final)

The following values are the current product proposal supplied by the owner. They must remain configurable in the game rules/configuration layer and must not be treated as permanently finalized until the owner confirms them.

| Setting | Proposed default | Status |
|---|---:|---|
| Initial blind stake | 10 chips | Proposed |
| Seen stake | 20 chips | Proposed |
| Show cost | Current applicable stake | Proposed |
| Sideshow tie | Requesting player loses | Proposed |
| Match ending | Host-controlled | Proposed |

Implementation notes:
- Store these values in a validated room/game rules configuration, not scattered UI constants.
- Persist the effective rules with each match so a match remains consistent if defaults change later.
- Validate stakes and Show/Sideshow eligibility on the authoritative server.
- Host-controlled ending means the host can end the session; it does not bypass safe round settlement or chip accounting.
- Keep these defaults editable until explicit final confirmation.

## Phases

### 0. Repository and delivery foundation
- Establish automated CI for tests, TypeScript and production build.
- Document architecture, trust boundaries and deployment responsibilities.
- Record current starter limitations and baseline.
- Exit: CI runs on the development branch and baseline checks are green.

### 1. Game-engine hardening
- Extract pure game rules into a reusable package.
- Add exhaustive hand-ranking, tie-breaker and Ace-edge tests.
- Model blind/seen state, legal actions and betting configuration.
- Implement side-pot-safe chip accounting and atomic settlement semantics.
- Add property and adversarial tests for conservation, invalid actions and insufficient funds.
- Exit: deterministic rules and settlement tests pass independently of the UI.

### 2. Backend and persistence
- Add Fastify server, typed API and runtime validation.
- Integrate Supabase Auth for identity.
- Connect Neon PostgreSQL through Drizzle migrations.
- Implement users, rooms, memberships, matches, rounds, actions and append-only chip ledger.
- Exit: authenticated room and profile APIs persist correctly.

### 3. Authoritative realtime multiplayer
- Add authenticated Socket.IO connections.
- Implement public/private room lifecycle and 2–8 human seats.
- Make server state authoritative; send filtered per-player and spectator projections.
- Add version checks, idempotency, reconnect and timeout handling.
- Exit: two or more real browser sessions can play without bots or client-trusted state.

### 4. Betting and showdown
- Implement configurable blind/seen stakes, raise limits, Show and Sideshow.
- Confirm and document the open rules before locking production defaults.
- Add timeout auto-fold and transactional settlement.
- Exit: all betting actions are validated on the server and covered by multiplayer tests.

### 5. Product UI
- Build landing/auth, dashboard, public lobby, room creation/join and waiting room.
- Build polished responsive game table, cards, betting panel and results.
- Add loading, empty, offline, reconnect and error states.
- Exit: complete core journey works on desktop and mobile web.

### 6. Social and progression
- Friends, invitations, private rooms, chat and emoji reactions.
- Spectator mode with strict private-card filtering.
- Profiles, match history, statistics and leaderboard.
- Exit: each feature has authorization, abuse controls and tests.

### 7. Security, QA and operations
- Test privacy boundaries, replay attacks, rate limits and reconnect races.
- Add Playwright journeys, accessibility checks and responsive regression coverage.
- Add monitoring, structured logs, health checks and graceful shutdown.
- Run load tests and measure action latency.
- Exit: documented release checklist passes.

### 8. Deployment and release
- Deploy the web app on Vercel.
- Deploy the persistent realtime server separately.
- Configure production secrets and database migrations safely.
- Verify production health, rollback procedure and privacy.
- Exit: owner-approved release is live.

## Current status

- Phase 0: in progress.
- Phases 1–8: not started.
- Current repository is a local prototype, not an online multiplayer product.
