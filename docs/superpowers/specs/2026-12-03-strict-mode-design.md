# React StrictMode - design (DIAGNOSIS finding 14)

Small change. Approved 2026-12-03.

## Intent

Turn on `reactStrictMode` so effect bugs surface in development, without changing how the game plays. It is the first item of the roadmap's "Later" row.

## How StrictMode affects this app

StrictMode is dev-only: it mounts, unmounts and remounts each component, so every effect runs twice (and render bodies run twice). Production builds are unaffected. The e2e suite runs a production build and vitest renders without `<StrictMode>`, so neither notices today.

Effects that are not safe to run twice:

- **`SelectionSunday`** - the second run sees the stale empty `tournamentTeams` from its render closure, so `setPlayinTeams` (push) and `setTournamentSeeds` (push) double the play-in lists and the region seeds (finding 38).
- **`PlayTournamentGames`** - replays round 1 twice; `recordRoundScore` does `playerScore +=`, so the displayed score doubles.
- **`PlayPlayinGames`** - applies the play-in results twice; likely idempotent, to confirm with a test.

Already safe: `App` resize listener, `PlayRegularSeasonGames` (cleanup + reads `weeksPlayed` from the store), `Tournament`'s `setRoundOneMatchups` (assignment; safe twice, but not on a real remount after the replay - fixed in review, see below), `RegularSeason`'s transition timer, `StartScreen` (sets the same values), `useRecoverFromSeasonRateLimit` (ref guard keyed by mutation id). The remaining effects (`AuthProvider`, `Dashboard`, `NavigationBar`, `SignupForm`, `ProtectedForm`, `TournamentActions`, `(private)/layout`, error pages) are audited in the plan.

## Approaches

1. **Chosen - make each step idempotent.** Effects read live Redux state (`useStore().getState()`) instead of render-time values, so a second run sees the work the first did; `setTournamentSeeds` replaces its lists instead of pushing; `setPlayinTeams` throws `GameDataError` on a team already listed (changed in review from skipping it). Fixes the cause, and also holds for a genuine remount.
2. Rejected - a `useRef` "already ran" guard per effect. Hides the problem, and a ref does not survive a real remount.

## Design

- Tests first: the game harness (`tests/game/helpers/renderWithStore.tsx`) renders inside `<React.StrictMode>`; the driver and full-run tests must fail on the doubled seeds and score before the fix.
- Fix `SelectionSunday`, `PlayTournamentGames` (and `PlayPlayinGames` if needed) and the two reducers as above.
- `next.config.js`: `reactStrictMode: true`.
- Review follow-up: `Tournament` builds round one only while it is empty, so remounting the game page after the replay keeps round one's results.
- `DIAGNOSIS.md`: mark findings 14 and 38 fixed; drop StrictMode from the "Later" row.

## Constraints / non-goals

- Gameplay and engine pins unchanged (the server plays the games; the browser draws no random numbers).
- No e2e run against a dev build.
- No unrelated refactors (phase enum is a separate step).

## Left to the builder

Exact shape of the live-state reads; whether any audited non-game effect needs a fix.
