# Game Phase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 16 flags in `store/appStateSlice.ts` with one `phase`, a `currentRound` and `loading`, with no change for players.

**Architecture:** `store/gamePhase.ts` holds the phase types and small pure helpers for checks that cover several phases. The slice moves between phases; components read `phase` / `currentRound` and keep their own timers. Moves driven by timers are guarded in the slice.

**Tech Stack:** TypeScript (strict), Redux Toolkit 1.9, React 18, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-game-phase-design.md`

## Global Constraints

- Branch `refactor/game-phase` (from `main`), one PR.
- No visible or gameplay change: `TIMER_BETWEEN_APP_STATES` (1 s) and `TIMER_TRIGGER_FADE` (0.1 s) keep their values, replay order and random draws stay as they are.
- Never run vitest with `-u`. Files under any `__snapshots__/` must have no diff.
- No `any`, `as any`, `@ts-ignore` in new code. Export new modules from their barrel.
- Commits use conventional prefixes and the session's `Co-Authored-By` line.

## Review Focus

1. A 429 arrives during `seasonEnter`: `AnimatePresence` keeps `RegularSeason` mounted while it fades out, so its 0.1 s timer still fires. The player must stay on the start screen. (Task 2)
2. Player returns from the dashboard during Selection Sunday: the remounted `RegularSeason` runs its timer again. They must stay on Selection Sunday. (Task 2)
3. Player clicks Start, leaves and returns within the second, and clicks Start again: the later timer must not restart the season fade. (Task 2)
4. Scores, the score panel and pick bars must still show in the recap, not only during `rounds`. (Task 1 helpers; Task 2 render pins)
5. Returning mid-season must not fade the tables in again. (Task 2)

---

### Task 1: Phase types and helpers

**Files:**
- Create: `store/gamePhase.ts`
- Modify: `store/index.ts` (export it)
- Test: `tests/unit/store/gamePhase.test.ts`

**Interfaces (produces):**

```ts
export const GAME_PHASES = [
  "start", "startExit", "seasonEnter", "regularSeason", "selectionSunday",
  "picks", "playin", "rounds", "recap",
] as const;
export type GamePhase = (typeof GAME_PHASES)[number];
export type PhaseState =
  | { phase: "rounds"; currentRound: ScoredRound }
  | { phase: Exclude<GamePhase, "rounds">; currentRound: null };
export function isStartPhase(phase: GamePhase): boolean;
export function isSeasonPhase(phase: GamePhase): boolean;
export function isTournamentPhase(phase: GamePhase): boolean;
export function hasReplayStarted(phase: GamePhase): boolean;
export function showsPickBars(phase: GamePhase): boolean;
```

- [ ] **Step 1: Write the failing test**

```ts
const CASES: [string, (phase: GamePhase) => boolean, GamePhase[]][] = [
  ["isStartPhase", isStartPhase, ["start", "startExit"]],
  ["isSeasonPhase", isSeasonPhase, ["seasonEnter", "regularSeason", "selectionSunday"]],
  ["isTournamentPhase", isTournamentPhase, ["picks", "playin", "rounds", "recap"]],
  ["hasReplayStarted", hasReplayStarted, ["rounds", "recap"]],
  ["showsPickBars", showsPickBars, ["playin", "rounds", "recap"]],
];
it.each(CASES)("%s is true in exactly its phases", (_name, check, expected) => {
  expect(GAME_PHASES.filter(check)).toEqual(expected);
});
it("exactly one screen shows in every phase", () => {
  for (const phase of GAME_PHASES)
    expect([isStartPhase, isSeasonPhase, isTournamentPhase].filter((c) => c(phase))).toHaveLength(1);
});
```

- [ ] **Step 2:** `npx vitest run tests/unit/store/gamePhase.test.ts` fails: module not found.
- [ ] **Step 3:** Implement `store/gamePhase.ts` and export it from `store/index.ts`.
- [ ] **Step 4:** Same command passes.
- [ ] **Step 5:** Commit `refactor: add game phase types and helpers`.

---

### Task 2: Switch the slice and everything that reads it

One task because removing the flags breaks every reader at once.

**Files:**
- Modify: `store/appStateSlice.ts`
- Modify: `src/components/App.tsx`; `RegularSeason/{RegularSeason,ConferenceGroups,PlayRegularSeasonGames,SelectionSunday}.tsx`; `Tournament/{Tournament,TournamentActions,TournamentMatchupCard,TournamentReplay,TournamentRound,PlayPlayinGames,PlayTournamentGames}.tsx`; `UI/{StartButton,StartScreen,TeamBar,PlayTournamentButton}.tsx` (all under `src/components/`)
- Modify: `src/hooks/usePlaySeason.ts` (comments only), `src/functions/tournament/layout/roundStateKeys.ts`, `src/functions/tournament/index.ts`, `src/utils/crashReporting/gameCrashContext.ts`
- Delete: `src/functions/tournament/getReplayRound.ts`, `tests/unit/functions/tournament/getReplayRound.test.ts`
- Create: `tests/unit/store/appStateSlice.test.ts`, `tests/game/helpers/phases.ts`
- Modify tests: every test and e2e file that names a flag or an old action (Step 5)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: `AppState = PhaseState & { loading: boolean }`, initial state `{ phase: "start", currentRound: null, loading: true }`, and these actions. Guarded moves do nothing from any other phase.

| Action | Replaces | Moves |
|---|---|---|
| `restartGame()` | same | any -> initial state |
| `activateStartScreen()` | same | any -> `start`, `loading: false` |
| `activateStartExit()` | `activateTransition` | `start` -> `startExit` (guarded) |
| `activateSeasonEnter()` | `activateRegularSeason` | `startExit` -> `seasonEnter` (guarded) |
| `activateRegularSeason()` | `deactivateTransition` | `seasonEnter` -> `regularSeason` (guarded) |
| `activateSelectionSunday()` | same | `regularSeason` -> `selectionSunday` (guarded) |
| `activatePicks()` | `activateTournament` + `activateTournamentSelectionStage` | any -> `picks`, `loading: false` |
| `activatePlayin()` | `activateTournamentPlayinGamesState` | any -> `playin` |
| `activateRound(round: ScoredRound)` | `activateTournamentStandardGames` and the five later-round actions | any -> `rounds` with that `currentRound` |
| `activateRecap()` | `activateTournamentRecap` | any -> `recap` |
| `loadingStarted()` / `loadingComplete()` | same | `loading` only |

Also produces `showsResults(round: DisplayRound, state: PhaseState): boolean`, and `GameCrashContext` with `phase: GamePhase; currentRound: ScoredRound | null` in place of `activeFlags`.

- [ ] **Step 1: Write the failing slice tests** in `tests/unit/store/appStateSlice.test.ts`, calling `appStateSlice.reducer` directly. `at(phase)` builds a state (`currentRound: 2` for `rounds`, else `null`; `loading: false`).

```ts
const GUARDED = [
  ["start", actions.activateStartExit(), "startExit"],
  ["startExit", actions.activateSeasonEnter(), "seasonEnter"],
  ["seasonEnter", actions.activateRegularSeason(), "regularSeason"],
  ["regularSeason", actions.activateSelectionSunday(), "selectionSunday"],
] as const;
it.each(GUARDED)("moves on from %s", (from, action, to) => {
  expect(reducer(at(from), action)).toEqual(at(to));
  for (const other of GAME_PHASES.filter((p) => p !== from))
    expect(reducer(at(other), action)).toEqual(at(other));
});
it("starts each round from any point of the replay", () => {
  for (const round of SCORED_ROUNDS)
    expect(reducer(at("playin"), actions.activateRound(round)))
      .toEqual({ phase: "rounds", currentRound: round, loading: false });
});
it("clears the round when the recap starts", () => {
  expect(reducer(at("rounds"), actions.activateRecap())).toEqual(at("recap"));
});
it.each([["activateStartScreen", "start"], ["activatePicks", "picks"]] as const)(
  "%s turns loading off", (name, phase) => {
    expect(reducer({ ...at("selectionSunday"), loading: true }, actions[name]())).toEqual(at(phase));
  });
it("restartGame returns to the initial state", () => {
  expect(reducer(at("recap"), actions.restartGame()))
    .toEqual({ phase: "start", currentRound: null, loading: true });
});
it("loading never changes the phase", () => {
  expect(reducer(at("startExit"), actions.loadingStarted())).toEqual({ ...at("startExit"), loading: true });
});
```

- [ ] **Step 2: Write the failing reader tests.**
  - `roundStateKeys.test.ts`, `showsResults`: `playin` and `1` are true in `picks`; for every pair of rounds in `SCORED_ROUNDS` from round 2 on, `showsResults(round, { phase: "rounds", currentRound })` is true exactly when `currentRound` is that round or later; rounds 2 to finals are false in `picks` and `playin`; `champion` is false at `currentRound: "finals"`; every round and `champion` are true in `recap`.
  - `crashReporting.test.ts`: fresh store gives `phase: "start", currentRound: null`; the tournament case uses `phase: "rounds", currentRound: "elite eight"` with `selectedRound: "sweet sixteen"` and expects both `currentRound: "elite eight"` and `tournamentRound: "sweet sixteen"`. `GameErrorBoundary.test.tsx` expects `game: objectContaining({ phase: "start" })`.
  - `regularSeasonTransition.test.tsx`: mount from `seasonEnter`; the existing two tests check `activateRegularSeason` is dispatched once / not at all. Add, each advancing `FADE_MS`:

```ts
it.each(["regularSeason", "selectionSunday"] as const)("a remount in %s stays there", ...) // phase unchanged
it("stays on the start screen when a 429 lands before the fade ends", ...)
// seasonEnter, mount, dispatch activateStartScreen() without unmounting, advance: phase is "start"
```

  - `ConferenceGroups.test.tsx`: the mocked `useSelector` ignores the store each test builds, so the two transition tests assert nothing useful. Make the mocked state's `appState` settable per test, then assert the class list contains `opacity-100` in `regularSeason` and `selectionSunday`, and does not contain it in `seasonEnter`.

- [ ] **Step 3:** `npx vitest run tests/unit/store tests/unit/functions/tournament/layout tests/unit/utils/crashReporting.test.ts tests/game/regularSeasonTransition.test.tsx` fails on missing actions and wrong values.

- [ ] **Step 4: Implement.** Components select `state.appState.phase` (and `currentRound` where needed) instead of the whole slice. Replace each check:

| Old check | New check |
|---|---|
| `startScreen` | `isStartPhase(phase)` |
| `transition` in `StartScreen`, `StartButton` | `phase === "startExit"` |
| `regularSeason` in `App`, `TeamBar` | `isSeasonPhase(phase)` |
| `PlayRegularSeasonGames` mounted | `phase === "regularSeason"` |
| `selectionSunday` | `phase === "selectionSunday"` |
| `ConferenceGroups` visible | `phase !== "seasonEnter"` |
| `tournament` in `App`, crash context | `isTournamentPhase(phase)` |
| `tournamentSelection` | `phase === "picks"` |
| `PlayPlayinGames` mounted, and its live check | `phase === "playin"` |
| `PlayTournamentGames` mounted | `phase === "rounds"` |
| `tournamentPlayGames`, and `started` in `TournamentActions` | `hasReplayStarted(phase)` |
| `tournamentPlayPlayinGames \|\| tournamentPlayGames` | `showsPickBars(phase)` |
| `tournamentRecap` | `phase === "recap"` |

  - `App` must keep one `<RegularSeason>` element for all three season phases, so it never remounts between them.
  - `PlayTournamentGames` reads `currentRound` from the live store in its effect (returns when `null`) and subscribes to `currentRound` so the effect re-runs. `AFTER_ROUND` maps each round to `activateRound(<next>)`; `finals` maps to `activateRecap()` then `toggleRecapDialog()`.
  - `PlayPlayinGames` ends with `activateRound(1)`.
  - `showsResults` compares positions in `SCORED_ROUNDS`. Remove `ResultsFlags`, `PLAY_FLAG` and `getReplayRound`.

- [ ] **Step 5: Update the remaining tests.** Only names and setup change; what a test says about the game does not.
  - `tests/game/helpers/phases.ts` exports `enterRegularSeason(store: AppStore): void`, dispatching `activateStartExit`, `activateSeasonEnter`, `activateRegularSeason`. Use it wherever a test mounts `PlayRegularSeasonGames` or calls `playSeason` on a store still at `start` (the Selection Sunday move is guarded). In `PlayRegularSeasonGames.test.tsx` call it before `actions.length = 0`. `playSeason` does not call it itself; document that in its contract comment.
  - Preloaded `selectionSunday: true` becomes `phase: "selectionSunday", currentRound: null`. `bracketRender`'s replay state becomes `phase: "rounds", currentRound: "finals"`.
  - `fullRun.ts`: `flagSequence` becomes `phaseSequence`, pushing `phase`, or `rounds: <round>` during rounds, on each change. Expected in `fullRun.test.tsx`: `startExit`, `seasonEnter`, `regularSeason`, `selectionSunday`, `picks`, `playin`, `rounds: 1`, `rounds: 2`, `rounds: sweet sixteen`, `rounds: elite eight`, `rounds: final four`, `rounds: finals`, `recap`.
  - `tournamentDrivers.test.tsx`: expected actions become `appState/activateRound` with the round as payload, and `appState/activateRecap`. The resume test cut by action type, which is no longer unique: parametrize by round (`1`, `"sweet sixteen"`, `"finals"`) and find the cut by type and payload.
  - `StartButton.test.tsx`: the four-flag assertions after a 429 become `toEqual({ phase: "start", currentRound: null, loading: false })`; "season running" becomes `phase === "seasonEnter"` (`RegularSeason` isn't mounted there).
  - `e2e/start.spec.ts`: `isSeasonPhase(phase)` is true. `e2e/game-flow.spec.ts`: before is `picks`, after is `start`.
  - `e2e/resize.spec.ts`: the season poll waits for `phase === "regularSeason"`; `seasonPlaying` is true in `seasonEnter`, in `regularSeason`, and in `selectionSunday` with no tournament teams yet; `stablePart` mid-playback replaces a season phase with the string `"season"` instead of deleting it, so a jump out of the season still fails.

- [ ] **Step 6: Verify.**
  - `npx tsc --noEmit` is clean (run `npm run build` once first if CSS-module errors show).
  - `npx vitest run` passes; `npm run lint` is clean.
  - `git status --short | grep __snapshots__` prints nothing.
  - `grep -rnE "tournamentPlay(Round|Sweet|Elite|Final|Games|Playin)|activateTransition|deactivateTransition|activateTournament|activeFlags|getReplayRound|appState\.(transition|startScreen|regularSeason|selectionSunday|tournament)" src app store tests e2e` prints nothing.
- [ ] **Step 7:** Commit `refactor: replace the game's phase flags with one phase`.

---

### Task 3: Docs and full verification

**Files:** Modify `CLAUDE.md`, `.claude/rules/game-engine.md`, `.claude/rules/e2e.md`, `docs/DIAGNOSIS.md`.

- [ ] **Step 1: Update the docs.**
  - `CLAUDE.md`, "Game state" bullet: driven by `phase` (the nine names in order) plus `currentRound` in `appStateSlice`; checks covering several phases use the helpers in `store/gamePhase.ts`; timed moves are guarded in the slice.
  - `game-engine.md`: `PlayTournamentGames` takes its round from `appState.currentRound`, not `getReplayRound`; `playSeason` needs a store in `regularSeason` (`enterRegularSeason`).
  - `e2e.md`: `appState.tournamentSelection` becomes `appState.phase === "picks"`.
  - `DIAGNOSIS.md`: mark finding 10 fixed with today's date and one sentence on the new shape; drop the phase enum from the "Later" row.
- [ ] **Step 2:** `npm run build` succeeds, then `npm run e2e` passes (about 4 minutes).
- [ ] **Step 3:** Commit `docs: describe the game phase`.
- [ ] **Step 4:** Open the PR once the user confirms. Say in it: no gameplay change, render and draw-order pins untouched, action names changed in the driver pins, and Sentry's game context now has `phase` and `currentRound` instead of `activeFlags`.
