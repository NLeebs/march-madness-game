# Dependency upgrades PR 3 (platform) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the app to Next 16, React 19, TypeScript 6 and ESLint 9 (flat config) without changing gameplay, layout or saved data. The PR also fixes the six effect patterns React's new lint rule flags, the wide e2e overlap flake and the PR 2 leftovers.

**Architecture:** Fixes that work on today's stack land first (effect refactors pinned by tests written against the old code, the e2e settle wait, the PR 2 leftovers). Then one task makes the platform jump (packages, async route params, async cookies, `middleware.ts` -> `proxy.ts`, React 19 types), one task replaces `next lint` with an ESLint 9 flat config, and the last task verifies build, Sentry and e2e and updates the docs.

**Tech Stack:** Next.js 16.5 App Router, React 19.3, TypeScript 6.0, ESLint 9.39 + `eslint-config-next` 16.5, Redux Toolkit 2, TanStack Query 5, Vitest 5, Playwright 1.66, `@sentry/nextjs` 11, `@supabase/ssr` 0.12.

**Spec:** `docs/superpowers/specs/2026-12-16-dependency-upgrades-design.md`, section "PR 3: platform" (approved 2026-12-18).

## Global Constraints

- Versions: `next` and `eslint-config-next` 16.5.x, `react`/`react-dom` 19.3.x with `@types/react`/`@types/react-dom` 19, `typescript` 6.0.x (`typescript-eslint` peer `<6.1`), `eslint` 9.39.x. Not ESLint 10, not TypeScript 7.
- No `--legacy-peer-deps`, no `--force`, no `ignoreDeprecations`, no audit exceptions without a reason in finding 19.
- No `any`, `as any`, `@ts-ignore`; no blanket lint disables in app code.
- Gameplay, layout and saved data unchanged. The engine pins (`tests/game/**`) must not change.
- Tailwind 4 and TypeScript 7 are out of scope.
- TDD: each behaviour change or refactor starts with a test that fails for the right reason, or for a refactor, a test that pins today's behaviour and passes on the old code.
- e2e rules (`.claude/rules/e2e.md`): no `waitForTimeout`; flakiness counts as a failure; new checks must be seen to fail (sabotage rule), and the sabotage is never committed.
- Conventional commits; trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never run writes or migrations against the hosted Supabase project.

## Review Focus

1. Game start after the `StartScreen` refactor: on first load, on restart (`tournamentYearId` cleared) and on picking another year, the same Redux actions in the same order and count as before. Pinned in Task 1.
2. Session cookies: a logged-in API call still sees the session once the server client reads cookies through the awaited store, and the proxy still refreshes it on the Node runtime. Pinned in Task 4 (unit) and checked on the preview in Task 6.
3. Login dialog: closes when someone logs in by any path, and does not reopen by itself on logout. Pinned in Task 1.
4. Sentry under Turbopack: the browser still reports through `/monitoring` and source maps upload on Vercel. Checked in Task 6.
5. Dashboard default year: the latest year shows until the player picks another, and the player's pick sticks. Pinned in Task 1.

## File map

| Area | Files |
|---|---|
| Effect refactors | `src/hooks/useMediaQuery.ts`, `src/components/Dashboard/Dashboard.tsx`, `src/components/General/NavigationBar.tsx`, `src/components/UI/StartScreen.tsx` |
| Their tests | `tests/unit/hooks/useMediaQuery.test.tsx` (extend), `tests/unit/components/Dashboard/Dashboard.test.tsx` (new), `tests/unit/components/General/NavigationBar.test.tsx` (extend), `tests/unit/components/UI/StartScreen.test.tsx` (new) |
| e2e flake | `e2e/support/game.ts` |
| PR 2 leftovers | `src/components/Tournament/PlayTournamentGames.tsx`, `src/components/RegularSeason/__tests__/PlayRegularSeasonGames.test.tsx`, `tests/game/helpers/fullRun.ts`, `tests/game/helpers/renderWithStore.tsx`, `tests/unit/formSchemas/formSchemas.test.ts` |
| Platform | `package.json`, `package-lock.json`, the 21 `app/api/**/[param]/route.ts`, their `tests/integration/*.test.ts`, `infrastructure/db/supabaseServer.ts`, `tests/unit/infrastructure/supabaseServer.test.ts` (new), `middleware.ts` -> `proxy.ts`, `tests/unit/middlewareMatcher.test.ts` -> `tests/unit/proxyMatcher.test.ts`, `next.config.js`, files `tsc` flags under React 19 types |
| Lint | `eslint.config.mjs` (new), `.eslintrc.json` (delete), `package.json` `lint` script, `tests/unit/hooks/queryHooks.test.tsx`, `e2e/support/test.ts`, `tests/unit/components/Tournament/bracketRender.test.tsx`, `src/components/General/CrashScreen.tsx` |
| Docs | spec status line + PR 3 "As built", `docs/DIAGNOSIS.md` finding 19 and tooling table, `CLAUDE.md` (Next.js 16, lint command, `proxy.ts`, tsc note), `.claude/rules/e2e.md` (if the type-check constraint note changes) |

---

### Task 1: Remove setState-in-effect from four components (on today's stack)

Do this before the upgrade so the pin tests run against the old code, with the old React.

**Files:** listed under "Effect refactors" and "Their tests" above.

**Interfaces:**
- Produces: `useMediaQuery(query: string): boolean` (unchanged signature). `Dashboard`, `NavigationBar` and `StartScreen` keep their props (none) and exports.

- [ ] **Step 1: Write the pin tests (they must pass on the current code)**

  - `useMediaQuery.test.tsx`, add `it("starts true when the query already matches")`: stub `matchMedia` with `matches: true`. `renderHook` gives `true` after mount. (Keep the existing modern/old listener test.)
  - `Dashboard.test.tsx` (new): mock `@/src/hooks` (`useAuth` → `{ user: { id: "u1" }, loading: false }`, `useProfile` → `{ data: { username: "p" }, isLoading: false }`, `useYears` → `{ data: [{ id: "y1", year: 2024 }, { id: "y2", year: 2025 }], isLoading: false }`). Mock `@/src/components` so that `SelectField` renders a native `<select>` wired to `value`/`onValueChange`, and `UserStatsDashboard`/`MadnessPrepDashboard` render their `yearId` as text. Tests:
    - `it("shows the latest year when none is picked")`: both dashboards get `"y2"`, and the select's value is `"y2"`.
    - `it("keeps the year the player picks")`: pick `"y1"`; both dashboards get `"y1"` and keep it after a rerender with the same years.
  - `NavigationBar.test.tsx`, add a `describe("login dialog")`. Make `useAuth` controllable (a mutable `let authUser` read by the mock), make `Dialog` render `open ? <div role="dialog" /> : null` from its `open` prop, and render a Login button when logged out (check the real markup for its text). Tests:
    - `it("closes the dialog when the player logs in")`: start logged out, click Login, dialog shown; set `authUser = { id: "u1" }` and rerender; dialog gone.
    - `it("does not reopen the dialog after logout")`: continue from the logged-in state; set `authUser = null` and rerender; no dialog.
  - `StartScreen.test.tsx` (new): render with a real store from `createAppStore({ extraMiddleware: [recorder] })`, where `recorder` pushes every action type. Mock `@/src/hooks` `useYears` (years y1, y2), `useTournamentScoringRules` (`{ data: { tournamentScoringRuleId: "r1" }, isLoading: false }`) and `useTeamStatistics(yearId)`, which returns a fixed `ConferenceMap` object per year id (same object reference on every call for the same id, `undefined` data for `""`). Build the maps with `tests/factories`. Mock `StartButton` to render its `yearId`. Tests:
    - `it("on first load picks the latest year and configures it once")`: the recorded action types, filtered to `appState/loadingStarted`, `teamStats/addToStateFromDB`, `teamStats/addConferenceArrays`, `teamSchedule/teamScheduleConfig`, `regularSeasonRecords/regularSeasonRecordConfig` and `appState/loadingComplete`, equal the exact sequence the current code produces. Before asserting, record it once from the current code and write it into the test as a literal array. The `StartButton` shows `"y2"`.
    - `it("configures the year the player picks")`: choose `"y1"` in the select; the sequence after the choice is recorded the same way (literal array), and the `StartButton` shows `"y1"`.
    - `it("starts again from the latest year when the tournament year clears")`: preload `tournament.yearId = "y1"`. `StartButton` shows `"y1"`. Dispatch the action that clears `tournament.yearId` (see the restart reducer in `store/`), then check `StartButton` shows `"y2"` and the action sequence after the clear (literal array, recorded from the current code).

- [ ] **Step 2: Run the pin tests on the current code**

  Run: `npx vitest run tests/unit/hooks/useMediaQuery.test.tsx tests/unit/components/Dashboard tests/unit/components/General/NavigationBar.test.tsx tests/unit/components/UI/StartScreen.test.tsx`
  Expected: all PASS. These pin today's behaviour. If a recorded sequence looks wrong (e.g. a config dispatched twice), it is still today's behaviour: keep it and ledger a note.

- [ ] **Step 3: Refactor**

  - `useMediaQuery`: `useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)`. `subscribe` is memoised on `query` and uses `addEventListener` when present, else `addListener`.
  - `Dashboard`: state holds only the player's pick (`""` = none). `selectedYearId = pickedYearId || latestYearId` (last year in `years`, else `""`). No effect.
  - `NavigationBar`: keep `isLoginDialogOpen`. Track the previous `user` in state, and during render, when `user` goes from none to someone, set the dialog closed (React's "adjust state when a prop changes" pattern). Remove the effect.
  - `StartScreen`: the player's pick lives in state, reset during render when `tournamentYearId` changes (same pattern). Compute `selectedYearId = tournamentYearId || pickedYearId || latestYearId`. Drop the `selectedYearTeamStats` copy: the dispatch effect keys on `teamStats` from the query. Keep, as effects, only Redux dispatches: `loadingStarted` when `tournamentYearId` is empty (on mount and when it clears), the four config dispatches when `teamStats` changes, and `loadingComplete` when the schedule fills. `handleSelectYear` sets the pick and dispatches `loadingStarted`, as now.

- [ ] **Step 4: Run the pin tests and the whole suite**

  Run: `npx vitest run`
  Expected: all PASS, with the same literal sequences.

- [ ] **Step 5: Commit**

  `git commit -m "refactor: derive state instead of setting it in effects"`

---

### Task 2: Wait for the bracket to settle before the overlap check

**Files:** Modify `e2e/support/game.ts` (`checkNoOverlap`).

**Interfaces:**
- Consumes: `waitForLayoutToSettle(page: Page, frames?: number, timeout?: number): Promise<void>` from `e2e/support/layout.ts`.

- [ ] **Step 1: Make `GamePage.checkNoOverlap(phase)` call `await waitForLayoutToSettle(this.page)` before `enforceLayout(...)`.**

- [ ] **Step 2: Sabotage check.** Temporarily force an overlap in the bracket (for example a large negative left margin on round-2 team buttons in the bracket column component). Run `npx playwright test e2e/wide.spec.ts --project=wide`.
  Expected: FAIL on `checkNoOverlap` with an "overlap by" message. It must not fail on the settle wait timing out. Revert the sabotage. `git diff` shows only `e2e/support/game.ts`. Make sure nothing still listens on port 3100 before the next run.

- [ ] **Step 3: Flake check.** Run `npx playwright test e2e/wide.spec.ts e2e/game-flow.spec.ts --project=wide --project=laptop --repeat-each 10 --workers 3`.
  Expected: 0 failures.

- [ ] **Step 4: Commit.** `git commit -m "test: let the bracket settle before checking for overlaps"`

---

### Task 3: PR 2 leftovers

**Files:** listed under "PR 2 leftovers" above.

- [ ] **Step 1: Pin the password character message.** In the `formSchemas.test.ts` password `describe.each`, add to `"keeps its password messages"` a case where both passwords are `"Password1ü"`. Expected messages: `password` and `confirmPassword` → `"Password can only contain letters, numbers, and special characters"`. Do the same for `signupFormSchema` if its regex message is the same (check the schema; use its exact text).
  Run: `npx vitest run tests/unit/formSchemas` → PASS (a pin on existing behaviour). Sabotage: change the message in one schema, watch the test fail, revert.

- [ ] **Step 2: Replace `AnyAction` with `UnknownAction`** in the four files. Run `npx tsc --noEmit` → no new errors, and `npx vitest run` → PASS.

- [ ] **Step 3: Commit.** `git commit -m "chore: finish the Redux Toolkit 2 and zod 4 follow-ups"`

---

### Task 4: Next 16, React 19, TypeScript 6

**Files:** listed under "Platform" above.

**Interfaces:**
- Produces: `proxy(request: NextRequest): Promise<NextResponse>` and `config` exported from `proxy.ts`. `createSupabaseServerClient()` stays synchronous, same return type. Route handlers: `GET(req: NextRequest, { params }: { params: Promise<{ ... }> })`.

- [ ] **Step 1: Install.** `npm i next@^16.5.3 react@^19.3.1 react-dom@^19.3.1` and `npm i -D @types/react@^19 @types/react-dom@^19 typescript@~6.0.3`. Leave `eslint`/`eslint-config-next` for Task 5. If npm reports a peer conflict for any runtime dependency, upgrade that dependency to a React 19-compatible release. If none exists, stop and report.
  Expected: install succeeds without `--legacy-peer-deps`.

- [ ] **Step 2: Failing test for the server client's cookies.** New `tests/unit/infrastructure/supabaseServer.test.ts`:
  - Mock `next/headers` so that `cookies` returns `Promise.resolve(store)`, where `store = { getAll: vi.fn(() => [{ name: "sb", value: "1" }]), set: vi.fn() }`.
  - Mock `@supabase/ssr` `createServerClient` to capture its third argument.
  - Test `it("reads cookies from the awaited store")`: call `createSupabaseServerClient()` (no await); `await options.cookies.getAll()` equals `[{ name: "sb", value: "1" }]`.
  - Test `it("writes refreshed cookies to the awaited store")`: `await options.cookies.setAll([{ name: "sb", value: "2", options: {} }], {})` → `store.set` called with `("sb", "2", {})`.
  - Test `it("ignores a write from a Server Component")`: make `store.set` throw; `setAll` resolves.
  Run: `npx vitest run tests/unit/infrastructure/supabaseServer.test.ts` → FAIL (`getAll` is not a function on the promise).

- [ ] **Step 3: Implement** in `supabaseServer.ts`: `async getAll()` / `async setAll()` each `await cookies()`. Keep the try/catch in `setAll`. Add the comment: route handlers can't set the no-cache headers `setAll` is handed, and the proxy has already refreshed the session (and set them). Run the test → PASS.

- [ ] **Step 4: Failing route tests.** In every `tests/integration/*.test.ts` that passes `params`, pass `params: Promise.resolve({...})`. Run `npx vitest run tests/integration` → the param routes FAIL (the use case gets `undefined`).

- [ ] **Step 5: Await params in the 21 route handlers** (type `{ params: Promise<{...}> }`; `const { id } = await params;` as the first line, before `try`, so the `handleApiError` path label can use the awaited values). Run `npx vitest run tests/integration` → PASS.

- [ ] **Step 6: Rename the middleware.** `git mv middleware.ts proxy.ts`, export `proxy` instead of `middleware`, same `config`. `git mv tests/unit/middlewareMatcher.test.ts tests/unit/proxyMatcher.test.ts`, import from `@/proxy`, and add `it("exports the proxy function")` (`typeof proxy === "function"`). Remove `experimental.instrumentationHook` from `next.config.js` and its comment.

- [ ] **Step 7: Type-check and fix React 19 types.** Run `npm run build` once (it regenerates `next-env.d.ts`), then `npx tsc --noEmit`. Fix each error at its source (`useRef` initial value, `JSX` → `React.JSX`, ref callbacks returning a value, `ReactElement` props now `unknown`). If Next 16's generated types make the CSS-module note in CLAUDE.md wrong, note it for Task 6.
  Expected: `tsc` clean.

- [ ] **Step 8: Build checks.**
  - `npm run build 2>&1 | tee <workspace>/build.log`: the build succeeds, and `grep -c "Failed to find font override values" build.log` gives `0`.
  - Note whether it built with Turbopack and whether the Sentry plugin printed any error or unsupported-bundler warning (Task 6 decides).
  - Check that the e2e build (`npm run e2e:build`) also succeeds.

- [ ] **Step 9: Images.** For the four `next/image` users (`StatListItem`, `TopStatListItem`, `TournamentRecapDialog`, `TeamBar`), check `quality` props and `src` forms against Next 16's defaults (`images.qualities` defaults to `[75]`, local `src` with a query string needs `images.localPatterns`). Configure `next.config.js` only for a prop actually used. Record what was checked in the commit body.

- [ ] **Step 10: Whole suite.** `npx vitest run` → PASS (count ≥ 2032 + new tests). Engine pins unchanged: `git diff --stat main -- tests/game` shows only Task 3's `UnknownAction` edits.

- [ ] **Step 11: Commit** (two commits are fine: "chore: upgrade to Next 16, React 19 and TypeScript 6" and "refactor: rename the middleware to proxy").

---

### Task 5: ESLint 9 flat config

**Files:** listed under "Lint" above.

- [ ] **Step 1: Install** `npm i -D eslint@^9.39.5 eslint-config-next@^16.5.3`. Move both from `dependencies` to `devDependencies`. Delete `.eslintrc.json`.

- [ ] **Step 2: `eslint.config.mjs`**: `const config = [...nextVitals, { ignores: [".next/**", "coverage/**", "playwright-report/**", "test-results/**", "next-env.d.ts"] }]; export default config;`, with `nextVitals` from `eslint-config-next/core-web-vitals`. `package.json`: `"lint": "eslint ."`.

- [ ] **Step 3: Run `npm run lint`.**
  Expected: the recon's test-file problems and the CrashScreen warning, and no `set-state-in-effect` (Task 1 removed them). Any other error is new: fix it at the source. If a rule fights a pattern the project wants, stop and add a ruling to the ledger.

- [ ] **Step 4: Fix at the source.**
  - `queryHooks.test.tsx`: rename the `call` field to `useCase` (a name the hooks rule treats as a hook) in both case tables and their uses.
  - `e2e/support/test.ts`: rename each fixture's `use` parameter to `provide`.
  - `bracketRender.test.tsx`: set `Component.displayName = \`motion.${tag}\``.
  - `CrashScreen.tsx`: a one-line `eslint-disable-next-line @next/next/no-location-assign-relative-destination` with the reason: a full load of `/` on purpose, because the crash screen must work when the router can't.
  - If a renamed `use` still trips the rule in `e2e/**`, turn off `react-hooks/rules-of-hooks` for `e2e/**` only, with a comment saying nothing there is React.
  Run `npm run lint` → 0 errors, 0 warnings. Run `npx vitest run` and `npx playwright test e2e/start.spec.ts --project=laptop` → PASS (the fixture rename works).

- [ ] **Step 5: Commit.** `git commit -m "chore: move to ESLint 9 flat config"`

---

### Task 6: Verify, Sentry under Turbopack, docs, PR

- [ ] **Step 1: Sentry.** With Turbopack the default, confirm `@sentry/nextjs` 11 supports it for `next build` (the docs, plus the Task 4 build log). If it doesn't, add `--webpack` to `build` and to `scripts/e2e/build.mts`, with a comment giving the reason. After the PR's Vercel preview builds, check the build log for the source-map upload. If the log isn't reachable, ask the user to check.

- [ ] **Step 2: Full local verification.** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build` (no font warning), `npm run e2e` (nothing on port 3100 first): all pass. `npm audit`: record the count. Every remaining advisory needs a reason in finding 19.

- [ ] **Step 3: Docs.**
  - Spec: status line "PR 3 built 2026-12-..". Add a PR 3 "As built" bullet with the rulings and anything that differed.
  - `docs/DIAGNOSIS.md`: finding 19 PR 3 summary (advisories before → after); the tooling table `npm run lint` row.
  - `CLAUDE.md`: "Next.js 16", lint command comment (`eslint .`, flat config), `middleware.ts` → `proxy.ts` everywhere (Crashes section, Adding an API endpoint step 1), the tsc note if Task 4 changed it.
  - `.claude/rules/e2e.md`: drop the "es5 target" type-check constraint if Next 16 no longer type-checks `e2e/` that way (check it, don't assume).
  - Commit: `git commit -m "docs: record dependency upgrades PR 3"`.

- [ ] **Step 4: Whole-branch review** (one fresh reviewer, most capable model), with the Review Focus above. Fix Critical/Important by TDD.

- [ ] **Step 5: PR.** Push `chore/deps-platform` and open the PR. The body covers the summary, the rulings, the test plan and the preview checks for the user (log in, play a full game, Dashboard default year, crash report via `/monitoring`). It ends with the Claude Code line.
