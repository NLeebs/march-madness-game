# Step 13a - RLS-first data access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** All app reads go through the cookie-scoped session client except round points (13b), service role is used only to save brackets, round points become publicly readable, and the dashboard-only endpoints require a signed-in user on the server.

**Architecture:** Repositories build `createSupabaseServerClient()` (session cookie, anon key; acts as `anon` with no session) instead of the service-role client. `persist_bracket` moves to its own service-role repository. One migration opens `tournament_round_scoring` for reads; pgTAP tests prove every table and RPC the app reads works for the role that will now call it. A new `requireSignedIn()` guards the 15 dashboard-only routes.

**Tech Stack:** Next.js 14 route handlers, `@supabase/ssr`, Supabase Postgres + pgTAP, vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-step13-rls-first-data-access-design.md`

## Global Constraints

- Service role stays only for `persist_bracket` and, until 13b, `TournamentRepository.getRoundPoints`. `supabaseServiceRole.ts` is imported by no other production file.
- The migration must work with the currently deployed code (which reads everything with service role). It auto-applies to production on merge.
- Tests first for every change (pgTAP before the migration; vitest before code).
- After the migration: `npx supabase db reset`, `npm run db:types`, commit `types/database.ts` if it changed (`npm run db:types:check` must pass).
- The four user routes keep `authorizeUserAccess`. Game routes (`years`, `team-statistics`, `tournament-scoring-rules`, `season`, `bracket/simulation`) and `rounds` get no sign-in check.
- No `any`, `as any`, `@ts-ignore`. Test-only casts carry a `// cast: <reason>` comment, as in `tests/unit/infrastructure/tournamentRepositoryYears.test.ts`.
- Commits use conventional prefixes and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A logged-out player finishes a game.** `POST /api/season` and `POST /api/bracket/simulation` now read `years`, `teams`, `conferences`, `rounds`, `tournament_scoring_rules` as `anon`. Test 01 already proves anon can select each; Task 1 adds `rounds`/`conferences` if missing. E2E can't see this (it fakes `/api`), so Task 5 includes a manual logged-out game against local Supabase.
2. **A signed-in player's dashboards show the same numbers as before.** The 16 dashboard RPCs are tested only as service role today; Task 1 adds tests that each returns the same rows as `authenticated`.
3. **A signed-in player's own data still loads.** `user_brackets` `select("*")` and `get_top_picked_teams_for_user_and_year` for one's own id, as `authenticated`. Task 1 tests both.
4. **A logged-out or expired-session caller of a dashboard endpoint** gets 401 and the use case is never called (Task 4, one test per route).
5. **An Auth outage on a dashboard request** gives 503 `AUTH_UNAVAILABLE` and is reported to Sentry, not 401, 500 or a crash (Task 4, `requireSignedIn` unit test). Only Auth's 400/401/403 mean logged out (401). (Changed during the build and the PR #32 review; this plan first said 401.)

---

### Task 1: Public read of round points + RLS read tests

**Files:**
- Create: `supabase/migrations/20261130120000_public_read_tournament_round_scoring.sql`
- Modify: `supabase/tests/database/01_reference_tables.test.sql` (round-scoring section, lines 62-73, and `plan(32)`)
- Create: `supabase/tests/database/24_rls_app_reads.test.sql`
- Modify (only if regenerated output differs): `types/database.ts`

**Interfaces:**
- Produces: `anon` and `authenticated` can `select` every row of `tournament_round_scoring` and cannot insert, update or delete it. 13b relies on this.

- [ ] **Step 1: Rewrite the round-scoring assertions in test 01**

Replace the role-claim section with:
- `anon sees tournament_round_scoring` (count = 1)
- `authenticated without user_role sees tournament_round_scoring` (count = 1)
- `user_role admin sees tournament_round_scoring` (count = 1; keep one role-claim case to show nothing regressed)
- `anon and authenticated have no write privilege on tournament_round_scoring`: `select is((select count(*) from (values ('anon'), ('authenticated')) r (role), (values ('INSERT'), ('UPDATE'), ('DELETE')) p (priv) where has_table_privilege(r.role, 'public.tournament_round_scoring', p.priv)), 0::bigint, ...)`

If test 01 has no `anon sees rounds` / `anon sees conferences` assertion, add them. Adjust `plan(n)` to the new count.

- [ ] **Step 2: Write test 24 (`24_rls_app_reads.test.sql`)**

Fixtures: copy test 10's year/conference/team and `global_team_stats` setup, plus enough `global_conference_stats` and `seed_matchup_stats` rows (see tests 10 and 11 for their inserts) that each RPC below returns at least one row for year `ya`; a user `user_a` with one bracket, one game and one pick in `ya` (`tests.create_bracket`, `tests.create_game`, `tests.create_pick`).

For each of these RPCs (args `p_year_id` = `ya`; `get_seed_matchup_upset_percentages_by_year_and_round` takes the args the `SeedRepository` call passes):
`get_most_upset_teams_by_year`, `get_teams_that_caused_most_upsets_by_year`, `get_teams_with_most_championships_by_year`, `get_teams_with_most_elite_eight_appearances_by_year`, `get_teams_with_most_final_four_appearances_by_year`, `get_teams_with_most_finals_appearances_by_year`, `get_teams_with_most_second_round_appearances_by_year`, `get_teams_with_most_sweet_sixteen_appearances_by_year`, `get_teams_with_most_tournament_appearances_by_year`, `get_top_performing_conferences_by_year`, `get_top_performing_non_power_conferences_by_year`, `get_top_performing_non_power_conference_teams_by_year`, `get_top_performing_teams_by_year`, `get_top_picked_conferences_by_year`, `get_top_picked_teams_by_year`, `get_seed_matchup_upset_percentages_by_year_and_round`:
- as `tests.authenticate_as_service_role()`, store its rows in a temp table `expected_<n>` (grant select to `authenticated`);
- as `tests.authenticate_as(user_a)`: `isnt_empty('select * from expected_<n>', '<rpc> fixture has rows')` and `results_eq('select * from public.<rpc>(...)', 'select * from expected_<n>', 'authenticated gets the same <rpc> rows as service_role')`.

Also, as `user_a`:
- `lives_ok('select * from public.user_brackets', 'authenticated can select * from own user_brackets')` and its count = 1;
- `get_top_picked_teams_for_user_and_year(user_a, ya)` returns 1 row with `pick_count` 1 (`user A gets own top picked teams`);
- `select count(*) from public.user_total_stats` runs without error.

Wrap in `begin; select plan(n); ... select * from finish(); rollback;` like the other files.

- [ ] **Step 3: Run the DB tests and watch the right ones fail**

Run: `npx supabase db start` (or `npx supabase db reset` if running), then `npx supabase test db`
Expected: test 01 fails only on the new round-scoring assertions (anon/authenticated see 0, write privileges present). Test 24 passes or fails; if any `results_eq` in 24 fails, stop: that RPC does not work for signed-in users and the spec's assumption is wrong. Report it before continuing.

- [ ] **Step 4: Write the migration**

```sql
-- Round points are not secret and the server scores tournaments with them;
-- step 13 reads them with the caller's session instead of service role.
drop policy "Allow role-based select on tournament_round_scoring" on public.tournament_round_scoring;
create policy "tournament_round_scoring_select_public" on public.tournament_round_scoring
  for select to anon, authenticated using (true);
revoke insert, update, delete on public.tournament_round_scoring from anon, authenticated;
```

Dropping the role-claim policy is a design call: the public policy covers every reader it allowed.

- [ ] **Step 5: Reset and run the DB tests**

Run: `npx supabase db reset; npx supabase test db`
Expected: all files pass.

- [ ] **Step 6: Regenerate types**

Run: `npm run db:types; npm run db:types:check`
Expected: check passes (policies don't change the generated types, so `types/database.ts` is most likely unchanged).

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261130120000_public_read_tournament_round_scoring.sql supabase/tests/database/01_reference_tables.test.sql supabase/tests/database/24_rls_app_reads.test.sql types/database.ts
git commit -m "feat(db): public read of tournament_round_scoring; test app reads under RLS"
```

---

### Task 2: Move bracket saving to its own service-role repository

**Files:**
- Create: `infrastructure/db/BracketPersistenceRepository.ts`
- Modify: `infrastructure/db/TournamentRepository.ts` (remove `persistBracket`)
- Modify: `application/useCases/tournament/PlayTournament.ts:1,65,147`
- Test: `tests/unit/infrastructure/bracketPersistenceRepository.test.ts`, `tests/unit/useCases/tournament/playTournament.test.ts`

**Interfaces:**
- Produces: `class BracketPersistenceRepository { persistBracket(payload: PersistBracketPayload): Promise<string> }`. The constructor calls `createSupabaseServiceRoleClient()`. Same behavior and error text as today's `TournamentRepository.persistBracket` (`"Failed to persist bracket: " + error.message`).

- [ ] **Step 1: Write the failing tests**

`bracketPersistenceRepository.test.ts` (mock `@/infrastructure/db/supabaseServiceRole` as in `tournamentRepositoryYears.test.ts`, fake `{ rpc }`):
- `calls persist_bracket with the payload and returns the bracket id`: `expect(rpc).toHaveBeenCalledWith("persist_bracket", { payload })`, result `"bracket-uuid"`.
- `throws on a Supabase error`: rejects with `"Failed to persist bracket: boom"`.

`playTournament.test.ts`: move the `persistBracket` mock from the `TournamentRepository` mock to a `vi.mock("@/infrastructure/db/BracketPersistenceRepository", ...)`; existing assertions on `mocks.persistBracket` stay unchanged.

- [ ] **Step 2: Run and watch them fail**

Run: `npx vitest run tests/unit/infrastructure/bracketPersistenceRepository.test.ts tests/unit/useCases/tournament/playTournament.test.ts`
Expected: FAIL, module `BracketPersistenceRepository` not found.

- [ ] **Step 3: Create the repository, delete `persistBracket` from `TournamentRepository`, and use the new class in `PlayTournament`** (create it next to `new TournamentRepository()`, only on the save path).

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/unit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add infrastructure/db/BracketPersistenceRepository.ts infrastructure/db/TournamentRepository.ts application/useCases/tournament/PlayTournament.ts tests/unit/infrastructure/bracketPersistenceRepository.test.ts tests/unit/useCases/tournament/playTournament.test.ts
git commit -m "refactor: move persist_bracket into a service-role-only repository"
```

---

### Task 3: Repositories read with the session client

**Files:**
- Modify: `infrastructure/db/ConferenceRepository.ts`, `PickRepository.ts`, `SeedRepository.ts`, `TeamRepository.ts`, `TournamentRepository.ts`, `UserRepository.ts`
- Create: `tests/unit/infrastructure/repositoryClients.test.ts`
- Modify: `tests/unit/infrastructure/tournamentRepositoryYears.test.ts`, `tests/unit/infrastructure/tournamentRepositoryRoundPoints.test.ts`

**Interfaces:**
- Consumes: Task 2 (no `persistBracket` left in `TournamentRepository`).
- Produces: every repository's constructor sets `this.supabase = createSupabaseServerClient()` from `@/infrastructure/db/supabaseServer`. `TournamentRepository.getRoundPoints` alone builds `createSupabaseServiceRoleClient()` inside the method, with the comment `// Step 13b: switch to this.supabase once migration 20261130120000 is live in production.`

- [ ] **Step 1: Write the failing test `repositoryClients.test.ts`**

Mock both client modules with `vi.fn()` returning `{}`. For each of `ConferenceRepository`, `PickRepository`, `SeedRepository`, `TeamRepository`, `TournamentRepository`, `UserRepository` (`it.each`): `new X()` calls `createSupabaseServerClient` once and `createSupabaseServiceRoleClient` zero times. And `BracketPersistenceRepository` calls the service-role client once and the server client zero times.

Update `tournamentRepositoryYears.test.ts` to mock and wire `@/infrastructure/db/supabaseServer` instead of the service-role module. `tournamentRepositoryRoundPoints.test.ts` keeps wiring service role for the query and also mocks `supabaseServer` (the constructor now calls it).

- [ ] **Step 2: Run and watch it fail**

Run: `npx vitest run tests/unit/infrastructure`
Expected: FAIL. The six repositories call the service-role client.

- [ ] **Step 3: Switch the six constructors; move `getRoundPoints` onto a local service-role client with the 13b comment.**

- [ ] **Step 4: Run all unit and integration tests**

Run: `npx vitest run`
Expected: PASS. Use-case tests mock the repositories, so only the infrastructure tests should have needed changes. Fix any other test that mocked `supabaseServiceRole` to reach a repository, by mocking `supabaseServer` instead.

- [ ] **Step 5: Commit**

```bash
git add infrastructure/db tests/unit/infrastructure
git commit -m "refactor: read through the session client so RLS applies (step 13a)"
```

---

### Task 4: `requireSignedIn` on the dashboard-only routes

**Files:**
- Create: `utils/api/requireSignedIn.ts`
- Test: `tests/unit/api/requireSignedIn.test.ts`
- Modify routes (call `await requireSignedIn();` first inside the `try`):
  `app/api/teams/appearances/[yearId]`, `.../championships/[yearId]`, `.../elite-eights/[yearId]`, `.../final-fours/[yearId]`, `.../finals/[yearId]`, `.../second-rounds/[yearId]`, `.../sweet-sixteens/[yearId]`, `app/api/teams/most-picked/[yearId]`, `app/api/teams/top-performers/[yearId]`, `app/api/teams/top-performers/non-power-conference/[yearId]`, `app/api/teams/upsets/caused/[yearId]`, `app/api/teams/upsets/prone/[yearId]`, `app/api/seeds/first-round/upset-percentage/[yearId]`, `app/api/team/[id]`, `app/api/conference/[id]` (each `route.ts`)
- Modify tests: the matching files in `tests/integration/` (`teamsWithMostTournamentAppearancesByYear`, `teamsWithMostChampionshipsByYear`, `teamsInMostEliteEightsByYear`, `teamsInMostFinalFoursByYear`, `teamsInMostFinalsByYear`, `teamsInMostSecondRoundsByYear`, `teamsInMostSweetSixteensByYear`, `mostPickedTeamsByYear`, `topPerformingTeamsByYear`, `topPerformingNonPowerConferenceTeamsByYear`, `teamsThatCausedMostUpsetsByYear`, `teamsMostUpsetProneByYear` (new file: there is no test for `upsets/prone` yet; follow `teamsThatCausedMostUpsetsByYear.test.ts`), `firstRoundSeedMatchupUpsetPercentageByYear`, `teamById`, `conferenceById`)

(The route list is 15 entries: the spec's "14" undercounted `teams/**`, which has 12 routes.)

**Interfaces:**
- Produces: `export async function requireSignedIn(): Promise<string>`. It returns the user id and throws `new UnauthorizedError("Sign in to view the dashboards", "SIGN_IN_REQUIRED")` when `createSupabaseServerClient().auth.getUser()` returns no user or a logged-out error (400/401/403). Any other error, or `getUser` throwing, is reported to Sentry and throws 503 `AUTH_UNAVAILABLE`. `utils/api` has no barrel; import by path like `authorizeUserAccess`.

- [ ] **Step 1: Write `requireSignedIn.test.ts`** (mock `@/infrastructure/db/supabaseServer`, as `tests/unit/api/getSessionUserId.test.ts` does):
- `returns the user id when signed in`: resolves `"user-1"`.
- `throws 401 SIGN_IN_REQUIRED when there is no user`: `getUser` → `{ data: { user: null }, error: null }`; rejects with an `UnauthorizedError` whose `statusCode` is 401 and `code` is `"SIGN_IN_REQUIRED"`.
- `throws 401 without reporting` for Auth errors with status 400, 401, 403.
- `reports an Auth outage and throws 503 AUTH_UNAVAILABLE`: `getUser` → `{ data: { user: null }, error: { status: 500, message: "down" } }` (also 429 and other 4xx).
- `reports a thrown error and throws 503 AUTH_UNAVAILABLE`: `getUser` rejects.

- [ ] **Step 2: Add to each dashboard integration test** a `vi.mock("@/utils/api/requireSignedIn", () => ({ requireSignedIn: (...a: unknown[]) => mockRequireSignedIn(...a) }))`, default `mockRequireSignedIn.mockResolvedValue("user-1")` in `beforeEach`, and one test:
- `returns 401 and does not call the use case when not signed in`: `mockRequireSignedIn.mockRejectedValue(new UnauthorizedError("Sign in to view the dashboards", "SIGN_IN_REQUIRED"))`; status 401, `json.error.message` equals that text, use-case mock not called.

- [ ] **Step 3: Run and watch them fail**

Run: `npx vitest run tests/unit/api/requireSignedIn.test.ts tests/integration`
Expected: the helper test fails (module missing), and the new 401 test in each dashboard file fails (status 200).

- [ ] **Step 4: Implement `requireSignedIn` and call it in the 15 routes.**

- [ ] **Step 5: Run the tests**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add utils/api app/api tests/unit/api tests/integration
git commit -m "feat(api): dashboard endpoints require a signed-in user"
```

---

### Task 5: Docs, full verification, manual logged-out game

**Files:**
- Modify: `docs/DIAGNOSIS.md` (finding 2: "Mostly fixed in step 13a" plus what remains for 13b; roadmap row 13: "13a done ..."), `.claude/rules/database.md` (line 16: repositories read with the session client; service role only in `BracketPersistenceRepository` and, until 13b, `getRoundPoints`; the `tournament_round_scoring` public read policy and test 24), `CLAUDE.md` (the "Persisting a bracket" paragraph: `BracketPersistenceRepository.persistBracket` instead of `TournamentRepository.persistBracket`; the "Adding an API endpoint" list: repositories use the session client, and dashboard-only routes call `requireSignedIn()`)

- [ ] **Step 1: Update the three docs as listed.**

- [ ] **Step 2: Full verification**

Run: `npm run lint; npx tsc --noEmit; npx vitest run; npx supabase test db; npm run db:types:check; npm run e2e`
Expected: all pass. E2E still passes because the fake backend answers every `/api` call.

- [ ] **Step 3: Manual check against local Supabase**

Point `.env.local` at the local stack (`npx supabase status` for the URL and keys; seed a year with teams first if the local DB has none) and run `npm run dev`. Then:
1. Logged out: play a full game through the tournament recap. It must save (check `select count(*) from user_brackets` goes up by one).
2. `curl -i http://localhost:3000/api/teams/most-picked/<yearId>` with no cookie: 401 `SIGN_IN_REQUIRED`.
3. Signed in: open the dashboards and confirm both tabs load.
Restore `.env.local` afterwards. If seeding a local year is impractical, say so in the PR and do this check on the Vercel preview instead (it shares the production database and does not save brackets).

- [ ] **Step 4: Commit**

```bash
git add docs/DIAGNOSIS.md .claude/rules/database.md CLAUDE.md
git commit -m "docs: step 13a RLS-first data access"
```
