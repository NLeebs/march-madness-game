# Game phase instead of flags (finding 10)

Status: approved 2026-12-15. Size: small change, one PR from `main` (`refactor/game-phase`).

## Why

`store/appStateSlice.ts` describes where the player is with 16 booleans, so impossible combinations (start screen and Final Four at once) are representable. One phase plus a current round makes later game changes safer. This is a cleanup, not a bug fix.

## Goals and non-goals

- Goal: impossible phase combinations can't be written; every "where are we?" check reads one value.
- Non-goal: any visible or gameplay change. Timings, animations, replay order and random draws stay as they are.
- Non-goal: `screenWidth` in Redux (finding 13, its own PR).

## Design

### State

```
start -> startExit -> seasonEnter -> regularSeason -> selectionSunday -> picks -> playin -> rounds -> recap
          (1 s)         (0.1 s)
```

- `phase` is one of those nine names.
- `currentRound` is a `ScoredRound` during `rounds` and `null` in every other phase; a discriminated union enforces it.
- `loading` stays a boolean: it is about team data, not where the player is.
- `transition` is gone. `startExit` is the start screen fading out while the ball bounces; `seasonEnter` is the season mounted but hidden, with no games playing yet.

### Moves

- Start moves `start -> startExit`. After `TIMER_BETWEEN_APP_STATES` the start button moves `startExit -> seasonEnter`. After `TIMER_TRIGGER_FADE` `RegularSeason` moves `seasonEnter -> regularSeason`.
- Timers stay in the components, but a timed move only applies from the phase it belongs to, so a late timer can't pull the player backwards.
- A rate-limited season request (429) goes back to `start` with `loading` off.
- Season to tournament is one action (`-> picks`, `loading` off), replacing two back-to-back ones. `AnimatePresence` still fades the season out; nothing in the game waits for that fade, so it has no phase.
- One action starts a round and takes the round, replacing the six per-round ones.

### Checks that cover several phases

Named helpers, so overlaps the flags had on purpose are kept:

- start screen on screen: `start`, `startExit`
- season on screen: `seasonEnter`, `regularSeason`, `selectionSunday`
- tournament on screen: `picks`, `playin`, `rounds`, `recap`
- bracket replay started (scores, play spacing, score panel): `rounds`, `recap`
- pick bars shown: `playin`, `rounds`, `recap`

`getReplayRound` is removed: `currentRound` replaces it. `showsResults` compares the round with `currentRound`.

### Crash reports

The Sentry game context sends `phase` and `currentRound` instead of `activeFlags`. `tournamentRound` (the selected round) is unchanged.

## Approaches

1. **Phase plus current round (picked).** Reads naturally at each check, and the union rules out impossible pairs.
2. A separate phase per round. No `currentRound`, but every round check has to decode the phase name.
3. Keep the flags, calculated from the phase. Fewer edits, but the code is still written around 16 flags.

For the fades: phases (picked), against fade state local to each component, which would replay the season's fade-in whenever a player came back from the dashboard mid-season.

## Testing

- New unit tests for the slice (every move, the timed-move guards) and the helpers, written first.
- Tests that name flags or old actions are updated; what they assert about the game stays the same.
- The bracket render snapshots and `tests/game/draworder` pins must pass unchanged (never `-u`).
- Full vitest, lint, `tsc`, build and e2e runs pass.

## Docs in the same PR

`CLAUDE.md` (game state paragraph), `.claude/rules/game-engine.md`, `docs/DIAGNOSIS.md` (finding 10 fixed).
