# Cards Arena realtime server

Includes Supabase-authenticated Socket.IO connections and an in-memory room lobby.

## Events
All requests require an authenticated socket and use an acknowledgement callback returning `{ ok: true, data }` or `{ ok: false, error }`.

- `room:create` — `{ maxPlayers?: number }` (2–6, default 6)
- `room:join` — `{ code: string }`
- `room:leave` — `{ code: string }`
- `room:get` — `{ code: string }`; membership required
- `room:updated` — broadcast to room members after changes

Room codes are six characters, case-insensitive. The verified Supabase user ID is the identity; client-supplied IDs are never accepted. Host transfers to the next seated member on departure. Disconnects clean up membership.

## Local development
Run `npm install` then `npm run dev`. Configure `PORT`, `HOST`, `WEB_ORIGINS`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY`. Socket clients send the access token as `auth: { accessToken }`.

## Limitation
Room state is in-memory and is lost on restart; this is not multi-instance safe. Neon persistence and authoritative gameplay are the next milestones. No game action trusts client-supplied cards, balances, winners, or turn ownership.