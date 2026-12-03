# React StrictMode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn on `reactStrictMode` and make the game's effects and reducers safe to run twice, without changing gameplay.

**Architecture:** The game test harness renders inside `<React.StrictMode>`, so the existing exact-dispatch tests catch double effects. The three replay/selection effects read live Redux state through `useStore().getState()` instead of render-time values; `setTournamentSeeds` replaces its arrays and `setPlayinTeams` skips a team already listed.

**Tech Stack:** Next.js 14, React 18, Redux Toolkit, vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-strict-mode-design.md`

> **Changed in review:** `setPlayinTeams` throws `GameDataError` on a team already listed instead of skipping it (Task 1's skip test became a throw test), and `Tournament` builds round one only while it is empty, so a remount after the replay keeps round one's results.

## Global Constraints

- Gameplay and engine pins unchanged: no `tests/game/draworder` pin may be regenerated.
- The exact replay dispatch order pinned by `tests/game/tournamentDrivers.test.tsx` ("drivers dispatch the whole replay in today's order") stays identical, now under StrictMode.
- No `useRef` "already ran" guards for the game effects (rejected approach).
- Branch `feat/strict-mode`; conventional commit prefixes; no docs-only PR (docs ride in this PR).

## Review Focus

1. A genuine remount of `PlayTournamentGames` mid-replay (e.g. `TournamentReplay` re-rendering) must resume at the next unplayed round, never replay one - covered by the live-state read and the StrictMode driver tests in Task 2.
2. `recordRoundScore` must get the picks from the store at replay time, not a stale render closure - Task 2 reads `tournamentPlayersPicks.picks` from `getState()`.
3. `SelectionSunday` mounted when `tournamentTeams` is already filled (restart/remount) must dispatch nothing - existing test with preloaded `tournamentTeams` in `selectionSunday.test.tsx`, now under StrictMode (Task 2).
4. `setTournamentSeeds` dispatched twice must leave 16 entries per region (finding 38) - Task 1 test.
5. Non-game effects (`AuthProvider`, `ProtectedForm`, `(private)/layout`, `useMediaQuery`, `Dashboard`, `NavigationBar`, `SignupForm`, `TournamentActions`, `StartScreen`, `useRecoverFromSeasonRateLimit`) were audited and are safe twice (cleanups, or idempotent sets, or existing ref guards); no change. A dev-mode smoke run in Task 3 confirms.

---

### Task 1: Idempotent seeding reducers (finding 38)

**Files:**
- Modify: `store/tournamentSlice.ts` (`setTournamentSeeds`, `setPlayinTeams`)
- Test: `tests/game/tournamentSlice.test.ts`

**Interfaces:**
- Produces: `setTournamentSeeds` assigns `state.tournamentSeeds[region] = seeds[region]` for each region; `setPlayinTeams` pushes only if the team is not already in that seed's list. Action shapes unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/game/tournamentSlice.test.ts`:
  - `it("setTournamentSeeds dispatched twice gives the same seeds as once")`: `const once = seeded(); const twice = reduce(once, tournamentActions.setTournamentSeeds());` then `REGIONS.forEach((r) => expect(twice.tournamentSeeds[r]).toEqual(once.tournamentSeeds[r]))` and each has length 16.
  - `it("setPlayinTeams ignores a team already listed")`: `const s = reduce(seeded(), tournamentActions.setPlayinTeams({ team: "p11a", seed: 11 }));` expect `s.playinTeams.elevenSeeds` toEqual `PLAYIN_11`; same with `"p16a"`, seed 16, `PLAYIN_16`.
- [ ] **Step 2: Run** `npx vitest run tests/game/tournamentSlice.test.ts` - expect both new tests FAIL (32 entries; duplicated team).
- [ ] **Step 3: Implement** the two reducer changes above.
- [ ] **Step 4: Run** `npx vitest run tests/game` - expect all PASS (existing pins unchanged).
- [ ] **Step 5: Commit** `fix: seeding reducers are safe to dispatch twice (finding 38)`

### Task 2: Game effects safe under StrictMode

**Files:**
- Modify: `tests/game/helpers/renderWithStore.tsx` (wrap in `<React.StrictMode>`)
- Modify: `src/components/RegularSeason/SelectionSunday.tsx`
- Modify: `src/components/Tournament/PlayPlayinGames.tsx`
- Modify: `src/components/Tournament/PlayTournamentGames.tsx`
- Test: existing `tests/game/selectionSunday.test.tsx`, `tests/game/tournamentDrivers.test.tsx`, `tests/game/fullRun.test.tsx` (and every other `renderWithStore` user) now run under StrictMode

**Interfaces:**
- Consumes: Task 1 reducers.
- Produces: `renderWithStore(ui, store)` renders `<React.StrictMode><Provider store={store}>{ui}</Provider></React.StrictMode>`; signature unchanged.

- [ ] **Step 1: Wrap the harness** in `<React.StrictMode>`; update its doc comment to say game components must be safe to mount twice.
- [ ] **Step 2: Run** `npx vitest run tests/game tests/unit/components/Tournament tests/unit/utils/storeSeason.test.ts` - expect FAIL in `tournamentDrivers.test.tsx` (duplicate `setTournamentGameResults` / `recordRoundScore` actions, "exactly the stored simulation's results", "whole replay in today's order", "playerScore equals simulation.score") and in `selectionSunday.test.tsx` (champion/play-in action lists doubled). Record which tests fail; any failure outside these files is investigated before continuing.
- [ ] **Step 3: `SelectionSunday`** - take `const store = useStore<RootState>()`; inside the effect read `appState.selectionSunday` and `tournament.tournamentTeams.length` from `store.getState()`; deps `[dispatch, store, selection]`. Keep the `!season` render throw.
- [ ] **Step 4: `PlayPlayinGames`** - at the top of the effect, return if `!store.getState().appState.tournamentPlayPlayinGames` (cleared by `activateTournamentStandardGames`, so the second run is a no-op). The missing-simulation `GameDataError` check stays first.
- [ ] **Step 5: `PlayTournamentGames`** - inside the effect compute `round` from `getReplayRound(store.getState().appState)` and read picks from `store.getState().tournamentPlayersPicks.picks`; keep `appState` subscribed via `useSelector` so the effect re-runs per round (deps `[dispatch, store, appState, simulation]`; drop the `playersPicks` selector). The missing-simulation check keeps its current position (after `round === null`).
- [ ] **Step 6: Run** the Step 2 command - expect all PASS with no pin changes (`git status` shows no change under `tests/game/draworder`).
- [ ] **Step 7: Commit** `fix: game effects are safe to run twice (StrictMode)`

### Task 3: Turn it on, docs, verification

**Files:**
- Modify: `next.config.js` (`reactStrictMode: true`)
- Modify: `docs/DIAGNOSIS.md` (finding 14 and 38 marked fixed; "Later" row drops "StrictMode on")
- Modify: `.claude/rules/game-engine.md` only if it describes `renderWithStore` - add one line that game tests render under StrictMode

- [ ] **Step 1:** Set `reactStrictMode: true`.
- [ ] **Step 2:** Docs: finding 14 -> "**Fixed (StrictMode PR).** `reactStrictMode: true`; the game harness renders under `<StrictMode>`; `SelectionSunday`, `PlayPlayinGames` and `PlayTournamentGames` read live store state so a second effect run does nothing extra." Finding 38 -> "**Fixed (StrictMode PR):** replaces instead of pushing." Remove "StrictMode on" from the Later row.
- [ ] **Step 3: Verify** `npm run lint`, `npx tsc --noEmit`, `npx vitest run` (all pass), `npm run e2e` (all pass).
- [ ] **Step 4: Dev smoke:** `npm run dev`, play one full game in the browser (season -> Selection Sunday -> picks -> tournament -> recap). Expected: 16 teams per region, final score equals the server's `score` in the `/api/bracket/simulation` response, no console errors beyond the known allowlist. If `.env.local` points at the hosted project, submitting picks saves a real bracket: ask the owner before submitting, or stop at the picks screen.
- [ ] **Step 5: Commit** `feat: turn on React StrictMode (finding 14)` including the spec and this plan.
