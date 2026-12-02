# Step 13b - Round points under RLS, empty user stats, session end Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Service role is used only by `BracketPersistenceRepository`. A player with no stats for a year sees an empty state instead of a 500. A player whose session the server rejects is signed out locally and sent home with one toast.

**Architecture:** `getRoundPoints` reads with the repository's session client. Migration `20261130120000` (live since 13a) made `tournament_round_scoring` public-read. `getUserTotalStatsByYearId` returns `null` for a missing row, end to end. A `QueryCache` `onError` in `createQueryClient` recognises the two "session rejected" 401 codes and calls `endExpiredSession()`. That function signs out locally; the existing `AuthProvider` listener and `app/(private)/layout.tsx` then do the redirect.

**Tech Stack:** Next.js 14, `@supabase/ssr` / `supabase-js`, TanStack Query v5, sonner, vitest + Testing Library, pgTAP.

**Spec:** `docs/superpowers/specs/2026-11-30-step13-rls-first-data-access-design.md` (section "Step 13b decisions")

## Global Constraints

- Branch `refactor/step13b-rls-round-points` off `main`; one PR; no docs-only PR (docs go in Task 4).
- No migration in this step. `tournament_round_scoring` is already public-read in production (`20261130120000`, deployed with PR #32). Task 1 Step 0 confirms this before any code.
- Tests first for every change (pgTAP before the repository switch; vitest before code).
- No `any`, `as any`, `@ts-ignore`. Test-only casts carry `// cast: <reason>`.
- Toast copy, exact: `Your session ended. Please log in again.`, toast id `session-ended`, `toast.info` (not `toast.error`: `e2e/support/errorWatch.ts` fails on error toasts).
- Empty-state copy, exact: `No brackets for this year yet`.
- Session-ended codes, exact: `SIGN_IN_REQUIRED` (`utils/api/requireSignedIn.ts`), `UNAUTHORIZED_USER_ACCESS` (`utils/api/authorizeUserAccess.ts`). Only with status 401.
- Commits use conventional prefixes and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **An Auth outage (503 `AUTH_UNAVAILABLE`) must not log anyone out.** Only the two 401 codes end a session (Task 3 test).
2. **A 403 `FORBIDDEN_USER_ACCESS` must not log anyone out.** The player is signed in, just not as that user (Task 3 test).
3. **The dashboard fires about 15 queries that all 401 together.** One toast, no crash. Repeated local sign-outs are harmless (Task 3 test: two calls, one toast id).
4. **`signOut` fails or throws.** `endExpiredSession` never throws: a rejected promise in a `QueryCache` callback would be unhandled (Task 3 test).
5. **A logged-out player's tournament still scores** now that round points are read as `anon`, join included (Task 1 pgTAP check; Task 4 preview check). E2E can't show this because it fakes `/api`.

---

### Task 1: Round points read with the session client

**Files:**
- Modify: `infrastructure/db/TournamentRepository.ts:171-176` (drop the service-role import if unused)
- Modify: `supabase/tests/database/01_reference_tables.test.sql` (round-scoring section, `plan(30)`)
- Modify: `tests/unit/infrastructure/tournamentRepositoryRoundPoints.test.ts`
- Modify: `tests/unit/infrastructure/repositoryClients.test.ts:35` (`SERVICE_ROLE_METHODS` becomes empty)

**Interfaces:**
- Produces: `TournamentRepository.getRoundPoints(): Promise<RoundPoints>`. The signature doesn't change, it just reads through `this.supabase`.

- [ ] **Step 0: Confirm the migration is live in production**

Run the Supabase MCP `list_migrations` (read-only). Expected: `20261130120000` is listed. If it's missing, stop and tell the user.

- [ ] **Step 1: pgTAP: anon runs getRoundPoints' exact query**

In 01's round-scoring section, add as `anon`:
`select is((select count(*) from (select s.score, s.created_at, r.round_name from public.tournament_round_scoring s join public.rounds r on r.id = s.round_id) q), 1::bigint, 'anon reads round points joined to rounds (getRoundPoints)')`
and the same as `authenticated` (no `user_role`). Bump `plan(30)` to `plan(32)`. Then run `npx supabase db start` and `npx supabase test db`. Expected: all pass, because the policies already exist. This pins the behavior; it isn't expected to fail first.

- [ ] **Step 2: Update the unit tests so they fail**

`tournamentRepositoryRoundPoints.test.ts`: mock `createSupabaseServerClient` to return `{ from }`, and mock `createSupabaseServiceRoleClient` as a `vi.fn()`. Add the test `reads round points with the session client, never service role`: expect `from` to be called with `"tournament_round_scoring"` and `createSupabaseServiceRoleClient` not to be called. Update the header comment. `repositoryClients.test.ts`: `SERVICE_ROLE_METHODS = new Set<string>()`, and drop the 13b comment.
Run `npx vitest run tests/unit/infrastructure`. Expected: FAIL (service role is still called).

- [ ] **Step 3: Switch `getRoundPoints` to `this.supabase`.** Remove the step 13b comment and the now-unused import.

- [ ] **Step 4: Run `npx vitest run tests/unit/infrastructure tests/unit/useCases/tournament`.** Expected: PASS. Also `grep -rn supabaseServiceRole --include=*.ts app application infrastructure utils src` should list only `BracketPersistenceRepository.ts` and `supabaseServiceRole.ts` itself.

- [ ] **Step 5: Commit** `refactor(db): read round points with the session client`

---

### Task 2: No stats for the year is an empty state, not a 500 (finding 65)

**Files:**
- Modify: `infrastructure/db/TournamentRepository.ts:142-164`
- Modify: `application/useCases/user/GetUserTotalStatsByYearId.ts` (return type only)
- Modify: `src/hooks/useUserStatisticsByYearId.ts`
- Modify: `src/components/Dashboard/UserStatsDashboard.tsx`
- Modify: `supabase/tests/database/24_rls_app_reads.test.sql:169` (the assertion text says `.maybeSingle()`)
- Create: `tests/unit/infrastructure/tournamentRepositoryUserTotalStats.test.ts`
- Modify: `tests/unit/useCases/user/getUserTotalStatsByYearId.test.ts`, `tests/integration/userStatistics.test.ts`
- Create: `tests/unit/components/Dashboard/UserStatsDashboard.test.tsx`

**Interfaces:**
- Produces: `TournamentRepository.getUserTotalStatsByYearId(userId: string, yearId: string): Promise<UserTotalStatsSupabase | null>`. The use case has the same return type. `GET /api/user-statistics/[userId]/[yearId]` answers 200 with the row or `null`.
- Produces: `useUserStatisticsByYearId` also returns `noStatsForYear: boolean`, which is `data === null` (true only after a successful fetch that found no row).

- [ ] **Step 1: Write the failing tests**
  - Repository (mock `createSupabaseServerClient` with a `from().select().eq().eq().maybeSingle()` chain, in the style of `tournamentRepositoryRoundPoints.test.ts`): `returns null when the player has no stats row for the year` (`maybeSingle` resolves `{ data: null, error: null }` → `null`); `returns the row`; `throws "Failed to fetch user total stats: <message>" on a Supabase error`.
  - Use case: `returns null when the repository finds no stats`.
  - Route: `returns 200 with null when the player has no stats for the year` (`json` is `null`).
  - Dashboard (mock `@/src/hooks` and `@/src/components` chart/loading pieces as needed): with `noStatsForYear: true` and nothing loading, it shows `No brackets for this year yet` and no `High Score` label; with stats, it shows `High Score` and not the empty text.

- [ ] **Step 2: Run them.** `npx vitest run tests/unit/infrastructure/tournamentRepositoryUserTotalStats.test.ts tests/unit/useCases/user tests/integration/userStatistics.test.ts tests/unit/components/Dashboard`. Expected: the new tests FAIL (`.maybeSingle` isn't a function in the mock chain, and the copy is missing).

- [ ] **Step 3: Implement.** In the repository, use `.maybeSingle()`, return `data` (which may be null), and delete the "No user total stats found" throw. Widen the use case's return type. In the hook, add `noStatsForYear`. In the dashboard, when `noStatsForYear` is true, render `<p>No brackets for this year yet</p>` in place of the sections fed by `useUserStatisticsByYearId` (the stat bubble grids and the top-picked champion and conference). Keep the bracket chart and top-picked teams as they are. Update test 24's assertion text to `.maybeSingle()`.

- [ ] **Step 4: Run Step 2's command, then `npx tsc --noEmit`.** Expected: PASS, with no new type errors.

- [ ] **Step 5: Commit** `fix(dashboard): show an empty state when a player has no stats for the year`

---

### Task 3: Sign out locally when the server rejects the session (finding 66)

**Files:**
- Create: `src/utils/endExpiredSession.ts` (export from `src/utils/index.ts`)
- Modify: `src/app/createQueryClient.ts`
- Modify: `src/app/Providers.tsx` (mount `<Toaster />` from `src/components/UI/shadComponents/sonner`)
- Create: `tests/unit/utils/endExpiredSession.test.ts`, `tests/unit/app/createQueryClient.test.tsx`

**Interfaces:**
- Produces: `isSessionEndedError(error: unknown): boolean` is true only for an `AppError` with `statusCode === 401` and `code` of `SIGN_IN_REQUIRED` or `UNAUTHORIZED_USER_ACCESS`.
- Produces: `endExpiredSession(): Promise<void>` calls `supabase.auth.signOut({ scope: "local" })` (browser client `@/infrastructure/db/supabaseClient`), then `toast.info("Your session ended. Please log in again.", { id: "session-ended" })`. It never throws: a sign-out error or rejection is logged with `console.error`, and the toast still shows.
- Produces: `createQueryClient()` adds `queryCache: new QueryCache({ onError })`, which calls `void endExpiredSession()` when `isSessionEndedError(error)`. The retry policy is unchanged.

- [ ] **Step 1: Write the failing tests**
  - `endExpiredSession.test.ts` (mock `sonner` and the browser supabase client; `src/test-setup.ts` already stubs `auth.signOut`):
    - `isSessionEndedError` is true for `new AppError("x", 401, true, "SIGN_IN_REQUIRED")` and `UNAUTHORIZED_USER_ACCESS`; false for 403 `FORBIDDEN_USER_ACCESS`, 503 `AUTH_UNAVAILABLE`, a 401 with no code, and a plain `Error`.
    - `endExpiredSession` calls `signOut` with `{ scope: "local" }` and `toast.info` with the exact copy and `{ id: "session-ended" }`.
    - Two calls use the same toast id both times.
    - It resolves (doesn't reject) when `signOut` rejects, and when it resolves `{ error }`.
  - `createQueryClient.test.tsx` (mock `@/src/utils/endExpiredSession`; render a `useApiQuery` with `fetch` stubbed, as `tests/unit/hooks/useApiQuery.test.tsx` does): a 401 body `{ error: { message: "m", code: "SIGN_IN_REQUIRED" } }` calls `endExpiredSession` once; a 503 `AUTH_UNAVAILABLE` and a 403 `FORBIDDEN_USER_ACCESS` never call it.

- [ ] **Step 2: Run `npx vitest run tests/unit/utils/endExpiredSession.test.ts tests/unit/app/createQueryClient.test.tsx`.** Expected: FAIL (the module isn't found).

- [ ] **Step 3: Implement** `src/utils/endExpiredSession.ts` and the `QueryCache` in `createQueryClient`, and mount `<Toaster />` in `Providers` next to `AuthProvider`'s children. If importing the shad `Toaster` (it uses `next-themes` `useTheme`, with no provider, so the theme is `"system"`) breaks any existing test, render it with `theme="light"`.

- [ ] **Step 4: Run `npx vitest run`** (whole suite, because `Providers` and `createQueryClient` are shared). Expected: PASS.

- [ ] **Step 5: Commit** `feat(auth): sign out locally when the server rejects the session`

---

### Task 4: Docs, verification, preview check, PR

**Files:**
- Modify: `docs/DIAGNOSIS.md` (finding 2: fixed, with service role only in `BracketPersistenceRepository`; findings 65 and 66: fixed in step 13b, with a one-line how; roadmap row 13: done)
- Modify: `CLAUDE.md:55` (drop "and, until step 13b, `TournamentRepository.getRoundPoints`"); in "Adding an API endpoint" step 4 or the crashes section, add one line: a 401 `SIGN_IN_REQUIRED` / `UNAUTHORIZED_USER_ACCESS` from any query signs the player out locally (`src/utils/endExpiredSession.ts`)
- Modify: `.claude/rules/database.md:16` (drop the 13b clause; mention test 01's anon round-points join check)

- [ ] **Step 1: Edit the docs above.**
- [ ] **Step 2: Verify:** `npx vitest run`, `npm run lint`, `npx tsc --noEmit`, `npx supabase test db`, `npm run db:types:check`, `npm run e2e`. Expected: all green (the e2e full run takes about 4 min).
- [ ] **Step 3: Commit** `docs: step 13b done (round points under RLS, findings 65-66)`
- [ ] **Step 4: Push and open the PR** (body ends with the Claude Code attribution line). Use the `GH_TOKEN` from `settings.local.json`, per the account split.
- [ ] **Step 5: Vercel preview check (manual, with the user).** On the PR's preview: (a) logged out, play a full game to the recap and confirm a score appears (round points read as anon); (b) signed in, open the dashboards and confirm the numbers load; (c) pick a year with no brackets and confirm `No brackets for this year yet`. Report the results in the PR. Don't merge; the user merges.
