# Card Arena — Proposed Game Rules

> Status: PROPOSED. These values are not final production rules. Keep them configurable until the owner explicitly confirms the final rules.

## Proposed defaults

| Setting | Proposed value |
|---|---|
| Initial blind stake | 10 chips |
| Seen stake | 20 chips |
| Show cost | Current applicable stake |
| Sideshow tie | Requesting player loses |
| Match ending | Host-controlled |

## Configuration requirements

- Rules belong in a validated game/room configuration.
- Do not hardcode these values across components or server handlers.
- Snapshot effective rules onto each match so later configuration changes do not alter an active match.
- The server is authoritative for stake calculation, action eligibility, Show/Sideshow outcomes and settlement.
- The host may end the match/session, but the server must first settle or safely close any active round according to the confirmed rules.
- UI should display the effective room rules before a player joins or starts a match.

## Open details to confirm before production

- Whether blind and seen stake amounts are fixed or can increase with raises.
- Minimum and maximum raise limits.
- Exact Show eligibility and payment when players have different blind/seen states.
- Whether a Sideshow can be requested only by adjacent players and its exact cost.
- Host departure and host-transfer behaviour.
- What happens to remaining chips when a host ends a match.

Do not infer answers to the open details. Keep them explicit in configuration and resolve them with the owner before production release.
