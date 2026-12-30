# Cards Arena realtime server

This is the backend foundation for the multiplayer migration. It is not yet a
complete game server.

## Current scope

- Fastify HTTP process with health and readiness endpoints.
- Socket.IO transport on the same persistent Node.js HTTP server.
- Strict environment parsing with Zod.
- Socket authentication through Supabase Auth's `/auth/v1/user` endpoint.
- Authenticated Supabase user ID is attached to server-side socket data.
- Connections fail closed when Supabase credentials are absent or invalid.

## Local development

From this directory:

```bash
npm install
npm run dev
```

The server listens on port 4000 by default. Configure:

- `PORT` and `HOST` for the listener.
- `WEB_ORIGINS` as a comma-separated allowlist.
- `SUPABASE_URL` as the Supabase project URL.
- `SUPABASE_PUBLISHABLE_KEY` as the project's publishable (or legacy anon)
  key. Never put a service-role or secret key in the browser.

Socket clients must pass the Supabase access token in
`auth: { accessToken }` when connecting, or as a Bearer authorization header.

## Security boundary

The server validates access tokens with Supabase before accepting sockets.
It does not trust client-supplied user IDs, cards, balances, winners, turn
ownership, or game-state transitions. Room membership authorization and
authoritative game actions must be implemented server-side before gameplay
events are enabled.

The readiness endpoint reports whether authentication is configured; it does
not claim that database persistence or multiplayer gameplay is ready.
