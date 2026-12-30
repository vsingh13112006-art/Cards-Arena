# Cards Arena realtime server

This is the first backend scaffold for the multiplayer migration. It is deliberately
not production-ready yet.

## Current scope

- Fastify HTTP process with a health endpoint.
- Socket.IO transport attached to the same persistent Node.js HTTP server.
- Strict environment parsing with Zod.
- Socket connections fail closed until Supabase JWT verification is implemented.
- Readiness remains HTTP 503 until authentication and database adapters are wired.

## Local development

From this directory:

```bash
npm install
npm run dev
```

The server listens on port 4000 by default. Configure `PORT`, `HOST`,
and comma-separated `WEB_ORIGINS` through environment variables.

## Security boundary

Do not add game actions that trust client-supplied cards, balances, winners,
turn ownership, or state transitions. The next backend step is to implement
Supabase token verification and room membership authorization before enabling
Socket.IO connections. Database persistence and authoritative game state follow
after that boundary is covered by tests.

This package is intentionally separate from the existing Vite client for now;
the monorepo/workspace migration will happen only after the server baseline is
independently installable and verified.
