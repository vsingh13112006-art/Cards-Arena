# Card Arena starter

A local, single-browser prototype of the three-card game in `CARD_ARENA_SPEC.md`.

## Run
Needs Node.js 20 or newer (built on 22).

    npm install
    npm run dev        # http://localhost:5173
    npm test
    npm run build      # type-check, then production build

## Implemented
2–8 seats, secure unbiased shuffle, dealing, all six hands and tie-breakers, split pots, fold/call/raise/show, 30 s auto-fold, next round and restart.

## Mocked or simplified
- Opponents are simple simulated players.
- Betting values in `src/config/game-config.ts` are provisional. A raise doubles the stake; Show needs exactly two players left and costs one stake.
- A short stack pays what it has; there are no side pots, so this is not a fair settlement rule.
- Hidden cards are only hidden in the UI: all state lives in the browser and is inspectable.

## Deferred
Sideshow (eligibility, cost and tie handling are open decisions), blind/seen play, backend, multiplayer, auth, database, rooms, friends, chat, spectators, leaderboard, history. No linter or browser tests yet.

## Roadmap
1. Move `src/game` to a shared package and run it on a Node server, using `crypto.randomInt`.
2. Send each client a filtered view; add Socket.IO, state versions and idempotency keys.
3. Add Supabase Auth and Postgres (Drizzle) with an append-only chip ledger.
4. Add rooms, social features and history.
