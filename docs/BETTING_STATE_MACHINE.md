# Betting State Machine

## Purpose

A pure, transport-independent state machine for the round betting rules. It is designed to run inside the future authoritative server. It does not expose private cards to clients, persist state, schedule timers, or authenticate users.

Implementation: src/game/betting-state.ts.

## State and transitions

- Phases: betting → complete.
- Player modes: blind and seen.
- Player statuses: active, folded, winner, eliminated.
- Actions: view, chaal, raise, pack, show, sideshow.
- Each action includes the actor identity at the call boundary and must provide the exact expected state version. Stale versions and out-of-turn actions are rejected.
- View is a same-turn transition: it changes blind to seen without charging chips.
- Chaal pays the current applicable stake.
- Raise sets a new blind-stake level and charges the player according to their blind/seen mode.
- Pack folds the current player. The final active player wins the pot.
- Show is available when two active players remain; it charges the current applicable stake, compares hands and settles the pot.
- Sideshow is available only after a cost is configured. It compares the requester with an eligible target. The requester loses ties.
- Timeout is represented by applyTurnTimeout, which packs the current player. The backend persists a deadline per turn, enforces it inside the action transaction, and sweeps expired rows every second. A restart does not reset deadlines; the first sweep after startup processes overdue turns.

## Versioning and accounting

- State transitions are immutable.
- Every accepted action increments the state version and appends an action-history entry.
- Chip values, pot and payouts must be non-negative safe integers.
- A player cannot pay more chips than their current balance.
- Pot settlement splits exact ties and distributes any indivisible remainder deterministically in winner order.
- The state machine is not a database transaction. The backend must serialize room actions and persist action + ledger + resulting state atomically, with idempotency keys.

## Provisional defaults

- Blind stake: 10 chips.
- Seen stake: 20 chips (2× blind).
- Show cost: current applicable stake.
- Sideshow tie: requester loses.
- Timeout: 30 seconds, then Pack.
- Raise increment: 10 chips, max blind stake: 400, max raises: 8. These raise limits are development placeholders.
- Sideshow cost is unset, so Sideshow is disabled by default.
- Adjacent-seat restriction is not enabled by default pending confirmation.

## Deliberately unresolved

Do not treat this document as final rules approval. Still to confirm: raise semantics and limits, Sideshow cost/eligibility/adjacency, Show eligibility details, match-ending and host-transfer policy, and whether the seen multiplier remains fixed after raises.
