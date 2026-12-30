# Card Arena — Proposed Game Rules

**Status: PROPOSED — NOT FINAL.** These values are current preferred defaults, not locked product rules. Keep them configurable until explicitly confirmed.

## Proposed betting defaults

| Setting | Proposed value | Notes |
|---|---:|---|
| Initial blind stake | 10 chips | Opening stake for a player acting blind. |
| Seen stake | 20 chips | Opening stake after a player has viewed their own cards. |
| Show cost | Current applicable stake | Resolve from the acting player's blind/seen state and active room configuration. |
| Sideshow tie | Requesting player loses | Applies only when a Sideshow is valid and the comparison is tied. |
| Match ending | Host-controlled | Host may request termination; the server must safely settle or close an active round first. |

## Configuration contract

- Keep these values in a validated, versioned room/game rules object. Do not scatter them across UI components or treat UI values as authoritative.
- Persist an immutable snapshot of effective rules with each match/round so later configuration changes cannot rewrite an active match.
- The authoritative server resolves applicable stakes and validates every betting action, balance, eligibility rule, and transition.
- Reject invalid, negative, non-finite, or unsafe-integer chip values. Never permit a negative balance.
- Host edits may take effect only at a safe lifecycle boundary. Changes must not alter a round already in progress.
- Treat these values as development/review defaults. Do not infer missing raise limits, Sideshow cost/eligibility, or other unspecified mechanics.

## Still to be confirmed

- Minimum/maximum raise and whether raises are capped by count, stake, or both.
- Whether blind and seen stakes are fixed amounts or a multiplier relationship.
- Sideshow cost, eligibility, response window, and adjacent-player requirement.
- Exact Show eligibility and applicable-stake calculation when players have different blind/seen states.
- Host termination behaviour during an active round, including settlement and disconnect/host-transfer policy.
- Whether a match also has a round or duration limit.

## Implementation boundary

The initial release uses non-redeemable virtual chips only. No deposits, withdrawals, cash prizes, or redeemable balances are part of this ruleset. The game server—not the browser—must own dealing, private hands, betting decisions, and settlement.
