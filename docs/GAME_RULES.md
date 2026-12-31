# Card Arena — Proposed Game Rules

**Status: PROPOSED — NOT FINAL.** Owner-selected values are provisional defaults. The implementation keeps them in a room-level rules snapshot so they can be changed before a round starts.

## Proposed betting defaults

| Setting | Proposed value | Implementation |
|---|---:|---|
| Initial blind stake | 10 chips | initialBlindStake: 10 |
| Initial seen stake | 20 chips | initialSeenStake: 20; currently a 2× multiplier of the blind stake |
| Show cost | Current applicable stake | Blind players pay the current blind stake; seen players pay the current seen multiplier |
| Sideshow tie | Requesting player loses | Implemented when Sideshow is enabled by configuration |
| Turn timeout | 30 seconds | Timeout transition folds/packs the current player |
| Match ending | Host-controlled | Match lifecycle policy remains outside the round betting state machine |

## Table capacity

A room's configured `max_players` value is the authoritative capacity at game start. The server locks the room row and validates the current member count against that value before dealing any cards. The current room product supports 2–6 seats; an over-capacity or inconsistent legacy room is rejected without creating a game session.

## Provisional development limits

These are implementation placeholders, not owner-confirmed game rules:

- Minimum raise increment: 10 chips.
- Maximum blind stake: 400 chips.
- Maximum raises per round: 8.
- Sideshow cost: unset; Sideshow is therefore disabled by default until the room config supplies a cost.
- Sideshow adjacent-seat requirement: currently false in the development default. Confirm exact eligibility before production.

## State-machine behaviour currently implemented

- A player starts blind. View changes that player to seen, increments the state version, and does not spend chips or pass the turn.
- Chaal charges the player's applicable stake.
- Raise sets a new blind-stake level and charges the raising player the corresponding blind/seen amount.
- Pack folds the current player. If one active player remains, that player receives the pot.
- Show is currently available when exactly two players remain active and the requester can pay the applicable stake. The engine compares active hands and settles the pot, splitting exact ties.
- Sideshow is disabled unless a cost is configured. Once enabled, it compares the requester with the selected eligible target; on a tie, the requester loses.
- Every action requires the expected state version and current player's identity. Stale and out-of-turn actions are rejected.
- The server persists a deadline for each active turn, applies Pack when it expires, and broadcasts the new private projections. Late player actions are checked against the deadline inside the same transaction, so they cannot race ahead of a timeout. Expired deadlines remain in PostgreSQL across server restarts.
- Betting transitions are pure in-memory functions. Persistence, transactionality, authentication, action idempotency across process restarts, and private player projections belong to the Multiplayer Backend milestone.

## Configuration contract

- Keep rules in a validated, versioned room/game rules object; do not scatter them across UI components or trust client-supplied values.
- Persist an immutable snapshot of effective rules with each match/round so later configuration changes cannot rewrite an active round.
- The authoritative server resolves applicable stakes and validates every action, balance, eligibility rule, and transition.
- Reject invalid, negative, non-finite, or unsafe-integer chip values. Never permit a negative balance.
- Host edits may take effect only at a safe lifecycle boundary. Changes must not alter a round already in progress.

## Still to be confirmed

- Whether seen stake remains a fixed 2× multiplier after raises.
- Minimum/maximum raise, raise increment semantics, and maximum raise count.
- Sideshow cost, eligibility, adjacent-seat requirement, and response timing.
- Exact Show eligibility and whether a player must be seen before requesting it.
- Host termination behaviour during an active round, including settlement and host transfer.
- Whether a match has a fixed round limit, duration, or host-only end condition.

## Implementation boundary

The initial release uses non-redeemable virtual chips only. No deposits, withdrawals, cash prizes, or redeemable balances are part of this ruleset. The game server—not the browser—must own dealing, private hands, betting decisions, and settlement.
