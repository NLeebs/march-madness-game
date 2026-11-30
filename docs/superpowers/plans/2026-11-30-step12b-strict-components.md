# Step 12b - Strict-clean components Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `src/components/**` has zero errors under `strict`, and `src/` is one entry on the ratchet list.

**Architecture:** Fix the 107 strict errors in `src/components` (measured 2026-11-30 with `npx tsc --noEmit -p tsconfig.strict.json`) in the spec's order of preference: tighten the type where it comes from, narrow at the use site, or add a typed accessor that throws `GameDataError`. Three small accessors cover the "stats / play-in / champion must exist here" cases. No gameplay or visible change.

**Tech Stack:** TypeScript, React 18, Redux Toolkit, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-25-step12-incremental-strict-design.md` (sections "Fix order of preference", "Test code", "12b", "12b decisions").

## Global Constraints

- No `any`, `as any`, `@ts-ignore`, `@ts-expect-error`. A `!` in production code only with a one-line comment naming the invariant; prefer the accessors from Task 1.
- No change to what a player sees. A guard takes the path the old code took. Where the old code would crash on missing data, throw (`GameDataError` in game code, plain `Error` elsewhere); never add an early return that skips a render.
- Engine pins, `tests/game/`, `tests/unit/components/Tournament/bracketRender.test.tsx` and e2e pass with unchanged assertions, expected values and pins. Test files get type-only edits only.
- `src/functions`, `src/hooks`, `store`, `types` are already on the ratchet list and must stay strict-clean after every task.
- Branch: `refactor/step12b-strict-components` (already created, spec commit on it). Commits use `refactor:` / `test:` / `docs:` prefixes and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Error count check after each task: `npx tsc --noEmit -p tsconfig.strict.json 2>&1 | grep -c "^src/components"`.

## Review Focus

1. **First render before `screenSize` is dispatched** (`screenWidth` was `undefined`, now `0`): the start screen must look the same. Covered: `StartButton` only uses `>=` comparisons, which are false for both; the tournament components render only after `App`'s mount effect. Task 2 Step 1 adds a test pinning the initial `uiState`.
2. **Dashboard stats that are `null`** (new user, nullable DB columns): the stat bubbles must render exactly what they rendered before (empty), and the trend arrows must compare as before. Task 4 uses `Number(a) >= Number(b)`, which is JS's own `>=` conversion (`null` -> 0, `undefined` -> NaN).
3. **Play-in placeholder in a TeamBar** (Selection Sunday, round one, champion slot showing "A OR B"): labels unchanged. Covered by the bracket render snapshot and e2e full games.
4. **Picking a team** (`TournamentMatchup` click): the `setPick` payload is unchanged when the buttons carry `data-team`/`data-seed`, which every rendered button does. Covered by e2e and `tests/game`.
5. **Start with no scoring rule loaded**: the store keeps its "unset" value `""` instead of `undefined`. Task 3 checks nothing reads `tournamentScoringRulesId` expecting `undefined`.

---

### Task 1: Data accessors that throw `GameDataError`

**Files:**
- Create: `src/functions/teamStatsData/requireTeamStats.ts` (export from `src/functions/teamStatsData/index.ts`)
- Create: `src/functions/tournament/requireBracketData.ts` (export from `src/functions/tournament/index.ts`)
- Test: `tests/unit/functions/teamStatsData/requireTeamStats.test.ts`, `tests/unit/functions/tournament/requireBracketData.test.ts`

**Interfaces:**
- Produces:
  - `requireConferenceMap(teamStats: ConferenceMap | undefined): ConferenceMap`: throws `GameDataError("requireConferenceMap: team stats are not loaded")`.
  - `requireTeamStats(teamStats: ConferenceMap | undefined, confArrs: ConferenceArrays, team: string): TeamStats`: uses `findTeamConference`; throws `GameDataError("requireTeamStats: team has no stats", { team, conference })` when the map, the conference or the team is missing.
  - `requirePlayinMatchups(roundOne: TournamentRoundMatchups): PlayinMatchup`: throws `GameDataError("requirePlayinMatchups: round one has no play-in games")`.
  - `requireChampion<T>(champion: { champion?: T[][] }): T`: returns `champion.champion[0][0]`; throws `GameDataError("requireChampion: no champion yet")` when any level is missing. Works for `state.tournament.champion` (`T = TournamentTeam`) and `picks.champion` (`T = TournamentPickTeam`).

- [ ] **Step 1: Write the failing tests.** Per function: returns the value when present (build with `buildConferenceMap({ ACC: { Duke: {} } })`, `{ ACC: ["Duke"] }`, `emptyBracket().roundOneMatchups`, `{ champion: [[{ team: "Duke", seed: "1" }]] }`); throws `GameDataError` with the message above when missing (`undefined` map; team in no conference; `{}` round one; `{}`, `{ champion: [[]] }` champion). For `requireTeamStats`, assert `details` includes `{ team: "Nowhere" }`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/functions/teamStatsData/requireTeamStats.test.ts tests/unit/functions/tournament/requireBracketData.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the four functions** with the signatures above.
- [ ] **Step 4: Run the tests again.** Expected: PASS. `npm run typecheck:strict` passes (new files are under listed `src/functions/`).
- [ ] **Step 5: Commit** `refactor(strict): accessors for team stats, play-in and champion`.

### Task 2: Tournament components and `screenWidth`

**Files:**
- Modify: `store/uiStateSlice.ts`: `screenWidth: number; screenHeight: number`, initial `0` and `0`. Why: the type now says what every reader assumes; before `App`'s mount effect only the start screen renders, and its `>=` checks are false for `undefined` and `0` alike.
- Modify: `src/components/UI/TeamBar.tsx`: logo via `requireTeamStats(...).logo` in the existing non-placeholder branch. Play-in: `const playin = isPlayin ? requirePlayinMatchups(roundOne) : null` (select `state.tournament.roundOneMatchups`), and the label expressions test `playin &&` in place of `isPlayin &&` (truthy exactly when `isPlayin` is). `{isPlayin || team}` stays.
- Modify: `src/components/Tournament/TournamentRecapDialog.tsx`: `requireChampion` for both selectors (select the `champion` objects, call the accessor in the body) and `requireTeamStats` for colour and logo.
- Modify: `src/components/Tournament/TournamentMatchup.tsx`: champion-ribbon colour via `requireTeamStats`; in the click handler read `team`, `seed` from `teamEl.dataset` and `opponent` from `opponentEl.dataset`, and throw `new Error("team-selection button lacks data-team/data-seed")` if any is `undefined` (every rendered button sets them).
- Modify: `Tournament.tsx`, `TournamentRound.tsx` (line 104: narrow the possibly-undefined lookup with the existing `region in ...` check's type, e.g. a typed key), `RoundSelectButton.tsx` (`getElementById("roundSelectionBar")`: throw `Error` if null, since the old code would throw on `.scrollLeft`), `RoundSelectBackButton.tsx`. `screenWidth` errors disappear with the slice change.
- Test: `tests/unit/store/uiStateSlice.test.ts` (create if missing)

- [ ] **Step 1: Write the test** `initial uiState has screenWidth 0 and screenHeight 0` (expect `uiStateSlice.reducer(undefined, { type: "init" })` toEqual `{ isRecapDialogOpen: false, selectedRound: 1, screenWidth: 0, screenHeight: 0 }`); run it, expect FAIL.
- [ ] **Step 2: Make the edits above**; the slice test passes.
- [ ] **Step 3: Verify.** The error count for `src/components/(UI/TeamBar|Tournament/)` is 0; `npx vitest run tests/unit/components tests/game` passes with the bracket render snapshot unchanged (`git diff --stat tests/` shows only the new test).
- [ ] **Step 4: Commit** `refactor(strict): tournament components strict-clean`.

### Task 3: Start screen, play button, dialog, App

**Files:**
- Modify: `src/components/UI/StartButton.tsx`: drop the explicit `useSelector<RootState, T>` generics (infer). `onSuccess: (result) => storeSeason(dispatch, result, requireConferenceMap(teamStats))`. The mouse handler parameter is `MouseEvent`. Style: `transform: !isLoading ? \`rotate(${elRotation}deg)\` : undefined` (React drops `false` and `undefined` alike).
- Modify: `src/components/UI/StartScreen.tsx`: pass `tournamentScoringRuleData?.tournamentScoringRuleId ?? ""` (`""` is the slice's own initial "unset" value). First `grep -rn tournamentScoringRulesId app application src store` to confirm no reader tells `undefined` from `""`. If one does, stop and report.
- Modify: `src/components/UI/PlayTournamentButton.tsx`: type the `Object.keys` iteration with `TournamentPlayerPickRound` and the region keys with `keyof RegionPicks`. Keep the same `every` chain (missing region arrays crashed before and may still throw; no `?? []`).
- Modify: `src/components/UI/Dialog.tsx`: `getElementById("modal-root")`: throw `Error("modal-root element is missing")` if null (`createPortal` threw on null before).
- Modify: `src/components/App.tsx`: `teamStats={requireConferenceMap(teamStatsObject.teamStats)}`. Only inside the `appState.regularSeason &&` branch, so the call runs only when that renders.

- [ ] **Step 1: Make the edits**; the error count for these five files is 0.
- [ ] **Step 2: Run** `npx vitest run` (all pass) and `npx tsc --noEmit` (no new non-strict errors).
- [ ] **Step 3: Commit** `refactor(strict): start screen and UI components strict-clean`.

### Task 4: Auth and dashboards

**Files:**
- Modify: `src/components/Context/AuthProvider.tsx`: `type AuthContextValue = { user: User | null; loading: boolean }` (`User` from `@supabase/supabase-js`), `createContext<AuthContextValue | null>(null)`, `useState<User | null>(null)`. `useAuth` already throws on `null`, so `Dashboard.tsx`'s `never` errors go away.
- Modify: `src/hooks/useTeam.ts`, `src/hooks/useConference.ts`: `id: string | null | undefined` (already `enabled: !!id`).
- Modify: `src/components/Dashboard/StatBubble.tsx`, `StatList.tsx` (`stat`, and `team`/`teamLogoRoute` where the dashboard passes optional values), `UserBracketChart.tsx` (`BracketData.created_at: string | null`): widen the prop types to what the callers pass (`number | string | null | undefined`). Render code unchanged. Check each widened prop's render path keeps the same output for `null`/`undefined`, e.g. `StatBubble`'s `stat ? ... : stat`.
- Modify: `src/components/Dashboard/UserStatsDashboard.tsx`: `bracketData={userBracketChartData}` typed via the widened `BracketData` (the `userBrackets ?` guard already excludes `undefined`; narrow with `?? []` only if TS cannot see it, which renders the same since that branch has data). Trends: `Number(lastThreeBracketAverage) >= Number(averageScore)` (same for last ten).
- Test: `tests/unit/components/Dashboard/StatBubble.test.tsx` (create): `renders nothing for the stat when stat is null` and `when stat is undefined`. Assert the current output; write and run it **before** widening the type, and expect it to pass both before and after (characterization).

- [ ] **Step 1: Write and run the StatBubble characterization test** on the unchanged component. Expected: PASS.
- [ ] **Step 2: Make the edits**; the error count for `Context/` and `Dashboard/` is 0; `npm run typecheck:strict` still passes for `src/hooks/`.
- [ ] **Step 3: Run** `npx vitest run`. Expected: all pass.
- [ ] **Step 4: Commit** `refactor(strict): auth and dashboard components strict-clean`.

### Task 5: ConferenceGroups test fixtures

**Files:**
- Modify: `src/components/RegularSeason/__tests__/ConferenceGroups.test.tsx`: replace each `{ "1": {}, ... }` `conferenceTeams` with `buildTeamMap({ "1": {}, ... })` from `@/tests/factories`. Assertions unchanged.

- [ ] **Step 1: Make the edit**; the error count for the file is 0.
- [ ] **Step 2: Run** `npx vitest run src/components/RegularSeason`. Expected: PASS. If an assertion now fails because a fixture field changed the render, stop and report; don't change the assertion.
- [ ] **Step 3: Commit** `test(strict): ConferenceGroups fixtures from factories`.

### Task 6: List `src/`, docs, full verification

**Files:**
- Modify: `scripts/typecheck/strictPaths.json`: replace the nine `src/...` entries with `"src/"`.
- Modify: `docs/DIAGNOSIS.md`: finding 15: "Fixed in step 12b: `src/components` strict-clean, `src/` listed; strict errors 215 -> N" (N measured). Roadmap row 12: 12b done, next 12c. Add any oddity found on the way as a new finding under "Found in step 12b".
- Modify: `CLAUDE.md` only if a statement there became wrong (expected: none).

- [ ] **Step 1: Edit the list and run** `npm run typecheck:strict`. Expected: exit 0, no advisory listing a `src/` sub-path.
- [ ] **Step 2: Full verification:** `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npm run typecheck:db-types`, `npm run e2e`. All pass. `git diff main --stat -- tests/game tests/unit/components/Tournament e2e` is empty.
- [ ] **Step 3: Update docs** with the measured count and commit `docs: step 12b done in diagnosis`.
