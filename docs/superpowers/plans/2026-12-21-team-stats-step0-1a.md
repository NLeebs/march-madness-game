# Team stats steps 0 + 1a Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Report per-phase timings from the three slow routes in a `Server-Timing` header and measure Start on a preview (step 0); add the additive Supabase schema that will hold team stats (step 1a).

**Architecture:** A tiny recorder in `utils/api/serverTiming.ts` is created per request in each route; the use cases take it as an optional last argument (default a no-op) and time their own phases. One additive migration adds `programs`, new columns on `teams` and `conferences`, snapshot and stats tables with RLS, and four functions; pgTAP test 29 is written first.

**Tech Stack:** Next.js 16 route handlers, vitest, Postgres/Supabase migrations, pgTAP.

**Spec:** `docs/superpowers/specs/2026-12-18-team-stats-step0-1a-design.md` (read it; this plan does not repeat its tables).

## Global Constraints

- Branch `feat/team-stats-step0-1a`; one PR; `docs/TEAM-STATS-PIPELINE.md`, the spec and this plan ship in it.
- No `any`, `as any`, `@ts-ignore`. Import `utils/api/*` modules directly (that folder has no barrel).
- Header names are fixed literals; the header carries only `name;dur=<ms, 1 decimal>` entries, nothing else.
- Callers that pass no timing recorder behave exactly as today.
- Migration is additive and must work with the deployed app (which still reads Firebase and runs `npm run migrate:teams-firebase-to-supabase`, inserting `teams` rows without the new columns).
- Every new function: `search_path ''`; `security invoker` unless stated; execute revoked from `public, anon, authenticated`.
- No new table gets change-tracking triggers. Clients get no insert/update/delete on any new table.
- Never write to the hosted project; it is touched only by the migration on merge (merge = owner's confirmation, already given).
- Run `npx vitest run`, `npx tsc --noEmit`, `npm run lint` after each code task; `npx supabase test db` after each DB task (`npx supabase db start` first; `npx supabase db reset` to apply a new migration).

## Review Focus

1. **Error responses keep their status and body and still carry `Server-Timing` with `total`** (a 400, 429 or 500 from `handleApiError`). Pinned in Task 3.
2. **A phase that throws rethrows the same error object** (a `ValidationError` inside a timed phase still becomes 400, a `RateLimitError` still 429 with `Retry-After`). Pinned in Tasks 1 and 3.
3. **A team added for a new season of an existing school links to the existing program**, and the program's name follows the latest year (e.g. a 2027 `Grambling` row joins the program created from 2023-2026). Pinned in Task 4.
4. **Firebase-shaped values sent as strings** (`"possessions": "69.1"`, `"rpi_rank": "178"`) are rejected by `ingest_team_stat_snapshot`, not coerced; step 1b must convert. Pinned in Task 5.
5. **A published snapshot is never altered by a re-ingest**: ingesting the same `(year, source, as_of)` after it was published creates a new draft and leaves the published one and its rows untouched. Pinned in Task 5.

---

### Task 1: Server-Timing recorder

**Files:**
- Create: `utils/api/serverTiming.ts`
- Test: `tests/unit/api/serverTiming.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ServerTimingPhase =
    | "checks" | "ratelimit" | "token" | "session" | "verify" | "load"
    | "rules" | "year" | "stats" | "teams" | "rounds" | "points"
    | "sim" | "sign" | "save" | "count";
  export interface ServerTiming {
    time<T>(phase: ServerTimingPhase, fn: () => T | Promise<T>): Promise<T>;
    header(): string;
  }
  export function createServerTiming(now?: () => number): ServerTiming; // now defaults to performance.now
  export const noServerTiming: ServerTiming; // time() just runs fn; header() returns ""
  export function withServerTiming<R extends Response>(response: R, timing: ServerTiming): R; // sets "Server-Timing" to timing.header(), returns the same response
  ```
- Header format: finished phases in the order they **started**, then `total` (creation to `header()` call): `stats;dur=812.4, sim;dur=95.1, total;dur=930.2`. Durations `toFixed(1)`. A phase still running when `header()` is called is left out.

- [ ] **Step 1: Write the failing tests** (`now` is a fake clock the test advances)
  - `lists phases in start order with one decimal, then total`: phases `stats` (0->812.44) and `sim` (812.44->907.5) -> header `"stats;dur=812.4, sim;dur=95.1, total;dur=907.5"` when `header()` is read at 907.5.
  - `orders overlapping phases by start, not finish`: start `rules` then `stats`, finish `stats` first -> `rules` listed first.
  - `records a phase that throws and rethrows the same error`: `await expect(timing.time("sim", () => { throw err })).rejects.toBe(err)`; header contains `sim;dur=`.
  - `returns fn's value`: `await timing.time("year", () => 7)` is `7`; async fn too.
  - `noServerTiming runs fn and has an empty header`.
  - `withServerTiming sets the header and returns the same response`: `new Response(null)` -> `res.headers.get("Server-Timing")` matches `/^total;dur=\d+\.\d$/`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/api/serverTiming.test.ts` - Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `utils/api/serverTiming.ts` per Interfaces. Reserve a slot in an array when a phase starts and fill its duration in a `finally`, so order is start order and throwing phases are recorded.
- [ ] **Step 4: Run** the test - Expected: PASS. Then `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 5: Commit** `feat: add a Server-Timing recorder for API routes`

### Task 2: Use cases time their phases

**Files:**
- Modify: `application/useCases/team/GetTeamStatisticsByYearId.ts`, `application/useCases/season/PlaySeason.ts`, `application/useCases/tournament/PlayTournament.ts`
- Test: `tests/unit/useCases/team/getTeamStatisticsByYearId.test.ts`, `tests/unit/useCases/season/playSeason.test.ts`, `tests/unit/useCases/tournament/playTournament.test.ts`

**Interfaces:**
- Consumes: `ServerTiming`, `createServerTiming`, `noServerTiming` (Task 1).
- Produces (last parameter optional, default `noServerTiming`):
  ```ts
  getTeamStatisticsByYearId(yearId: string, timing?: ServerTiming): Promise<ConferenceMap> // phases: year, stats
  playSeason({ yearId }: { yearId: string }, timing?: ServerTiming): Promise<PlaySeasonResult> // rules, year, stats, sim, sign
  playTournament(dto: PlayTournamentDto, timing?: ServerTiming): Promise<PlayTournamentResult> // verify, load (around the Promise.allSettled), teams, rounds, points, rules, year, stats, sim, save (only when it saves)
  ```
- In `playSeason` and `playTournament`, pass `timing` on to `getTeamStatisticsByYearId(yearId, timing)`. `sim` wraps `simulateSeason`+`compactSeason` / `simulateTournament`; `sign` wraps `signFieldToken`; `verify` wraps `verifyFieldToken`; `save` wraps `persistBracket`. The `ValidationError` checks stay outside timed phases except where they already sit inside a timed call.

- [ ] **Step 1: Write the failing tests**, one per use case, passing a `createServerTiming()` and asserting header phase names (strip durations: `timing.header().split(", ").map(e => e.split(";")[0])`):
  - `getTeamStatisticsByYearId records year then stats` -> `["year", "stats", "total"]`.
  - `playSeason records its phases` -> contains `rules`, `year`, `stats`, `sim`, `sign`, and `sim` comes before `sign`.
  - `playTournament records its phases` (non-preview, save mocked) -> contains `verify`, `load`, `teams`, `rounds`, `points`, `rules`, `year`, `stats`, `sim`, `save`; `verify` first.
  - `playTournament on a preview records no save` (`vi.stubEnv("VERCEL_ENV", "preview")`) -> no `save`.
  - The `playSeason`/`playTournament` tests mock `getTeamStatisticsByYearId`, so there `year` and `stats` are not asserted from the header; instead assert `mocks.getTeamStatisticsByYearId` was called with `(YEAR_ID, timing)` (the same recorder object). Drop `year`/`stats` from those two lists.
- [ ] **Step 2: Run** the three files - Expected: FAIL (phases missing).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run` (whole suite: existing tests must pass unchanged), `npx tsc --noEmit`, `npm run lint` - Expected: all PASS.
- [ ] **Step 5: Commit** `feat: time the phases of the season, stats and tournament use cases`

### Task 3: Routes send Server-Timing

**Files:**
- Modify: `app/api/season/route.ts`, `app/api/team-statistics/[yearId]/route.ts`, `app/api/bracket/simulation/route.ts`
- Test: `tests/integration/season.test.ts`, `tests/integration/teamStatistics.test.ts`, `tests/integration/bracketSimulation.test.ts`

**Interfaces:**
- Consumes: Task 1 (`createServerTiming`, `withServerTiming`), Task 2 signatures.
- Route shape: `const timing = createServerTiming();` before `try`; success `return withServerTiming(NextResponse.json(...), timing)`; catch `return withServerTiming(handleApiError(error, path), timing)`.
- Phases: season - `checks` (security middleware, `enforceBurstLimit`, `validateRequest`, in that order, burst limit still before the body is read), `ratelimit`, then `playSeason(body, timing)`. team-statistics - `getTeamStatisticsByYearId(yearId, timing)` only. simulation - `checks`, `token`, `ratelimit`, `session`, `playTournament(dto, timing)`, `count` (only after a save).

- [ ] **Step 1: Write the failing tests** (use cases mocked as today; helper `phases(res) = res.headers.get("Server-Timing")!.split(", ").map(e => e.split(";")[0])`):
  - season: `success carries checks, ratelimit and total`; `passes its recorder to playSeason` (mock implementation calls `timing.time("sim", () => 0)`; header then contains `sim`); `a 400 bad body carries checks and total, not ratelimit`; `a 429 keeps Retry-After and carries Server-Timing`.
  - team-statistics: `success carries total and the use case's phases` (mock calls `timing.time("stats", ...)`); `a 500 carries total`.
  - simulation: `a saved bracket carries checks, token, ratelimit, session, count, total`; `a preview result (bracketId null) has no count`; `a forged token's 4xx carries checks and token but not ratelimit`.
  - Update existing call assertions to the new arity: `toHaveBeenCalledWith({ yearId: YEAR_ID }, expect.anything())`, same for `playTournament` and `getTeamStatisticsByYearId(yearId, expect.anything())`.
- [ ] **Step 2: Run** the three files - Expected: new tests FAIL (no header).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: send Server-Timing from the season, stats and simulation routes`

### Task 4: Migration part 1 - programs, new columns, conference keys, linking

**Files:**
- Create: `supabase/migrations/<timestamp>_team_stats_schema.sql` (timestamp: `npx supabase migration new team_stats_schema`)
- Create: `supabase/tests/database/29_team_stats_schema.test.sql`

**Interfaces:**
- Produces (spec "Step 1a" for columns and checks):
  - `public.programs(id, slug, name, cbbd_team_id, created_at)`; `teams.program_id/mascot/primary_color/secondary_color`, partial unique `(program_id, year_id) where program_id is not null`; `conferences.key`, `conferences.cbbd_conference_id`.
  - `public.set_conference_keys() returns integer` - execute revoked from `public, anon, authenticated, service_role`.
  - `public.link_team_programs() returns integer` - execute granted to `service_role` only.
  - Slug: `trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'))`.
  - Conference map (display name -> key), exactly: `ACC acc, America East americaEast, American Athletic americanAthletic, ASUN asun, Atlantic 10 atlantic10, Big 12 big12, Big East bigEast, Big Sky bigSky, Big South bigSouth, Big Ten bigTen, Big West bigWest, CAA caa, CUSA cusa, Horizon horizon, Ivy League ivy, MAAC maac, MAC mac, MEAC meac, Missouri Valley missouriValley, Mountain West mountainWest, NEC nec, Ohio Valley ohioValley, Pac 12 pac12, Patriot patriot, SEC sec, Southern southern, Southland southland, Summit League summit, Sun Belt sunBelt, SWAC swac, WAC wac, WCC wcc` (copy of `conferenceNameMap` in `scripts/migrations/firebaseToSupabaseTeamMigration.mjs`).
  - Rename aliases (old -> current): `Grambling State -> Grambling`, `UIC -> Illinois Chicago`, `Central Connecticut State -> Central Connecticut`, `Texas A&M-Commerce -> East Texas A&M` (hosted: old names 2023-2024, new 2025-2026, rechecked 2026-12-21). Keep them as a `values` list in the function (step 2 replaces this with CBBD ids).
  - Linking: unlinked team's program key = slug of (alias target if its name is an old name, else its name); reuse the program with that slug or create it; set `programs.name` to the name of that program's team in the latest year. Skip the `teams` update entirely when no row has a null `program_id` (no change-tracking row).
  - The migration ends with `select public.set_conference_keys(); select public.link_team_programs();`.
- Hosted result expected on deploy: 32 keys set, 363 programs, every `teams` row linked.

- [ ] **Step 1: Write the failing tests** in file 29 (`begin; select plan(N); ... select * from finish(); rollback;`, fixtures via `tests.create_year/create_conference/create_team`):
  - Structure: `has_table('public','programs')`, `has_column` for each new column, `col_type_is` for the typed ones.
  - Slug check rejects `'Bad Slug'`; colour check rejects `'red'` and accepts `'#A1b2C3'`; conference key check rejects `'ACC'`.
  - `link_team_programs`: fixtures in 2024 `Duke`, `Grambling State`, `UIC`, `Central Connecticut State`, `Texas A&M-Commerce`, `St. John's` and in 2025 `Duke`, `Grambling`, `Illinois Chicago`, `Central Connecticut`, `East Texas A&M`, `St. John's` -> returns 12; 6 programs; `Grambling State` and `Grambling` share one program named `Grambling` (same for the other three); slug of `St. John's` is `st-john-s`, of `Texas A&M-Commerce`'s program `east-texas-a-m`.
  - Second run returns 0 and `stats.input_changes` gains no row (count before = after).
  - **Review Focus 3:** add a 2026 `Grambling` team, run again -> returns 1, program count unchanged, team linked to the existing `grambling` program.
  - Privileges: `has_function_privilege` false for anon/authenticated, true for service_role on `link_team_programs()`; false for anon/authenticated/service_role on `set_conference_keys()`.
  - `set_conference_keys`: on fixture conferences with all 32 names -> returns 32 and every `key` matches the map (one `results_eq` over a `values` list); second run 0; after renaming one fixture conference to `'Pac-12'` and nulling keys -> `throws_ok`. Put the empty-table case first in the file, before any fixture exists: `is(public.set_conference_keys(), 0)` with no raise.
  - Note: local `conferences` and `teams` start empty (no seed), so the migration's own calls set and link nothing locally.
- [ ] **Step 2: Run** `npx supabase test db` - Expected: file 29 FAILS (no table `programs`); others pass.
- [ ] **Step 3: Write the migration part 1** per Interfaces and spec. RLS on `programs` with `programs_select_public` (`using (true)`); `revoke insert, update, delete on public.programs from anon, authenticated`.
- [ ] **Step 4: Run** `npx supabase db reset` then `npx supabase test db` - Expected: all PASS.
- [ ] **Step 5: Commit** `feat: add programs and link teams and conferences to stable keys`

### Task 5: Migration part 2 - snapshots, stats, ingest, publish, RLS

**Files:**
- Modify: the Task 4 migration (append)
- Modify: `supabase/tests/database/29_team_stats_schema.test.sql` (append), `supabase/tests/database/22_client_table_privileges.test.sql`

**Interfaces:**
- Consumes: Task 4 tables.
- Produces (columns, checks, constraints and raise conditions exactly as in the spec's `team_stat_snapshots`, `team_season_stats`, `ingest_team_stat_snapshot`, `publish_team_stat_snapshot` sections):
  - `public.ingest_team_stat_snapshot(payload jsonb) returns uuid` - raises SQLSTATE `22023`; top-level keys allowed: `year, source, as_of, checks, teams` (`checks` optional); team keys: `team_id` plus the 14 stat columns; every stat must have `jsonb_typeof = 'number'`. Deletes an existing **draft** with the same `(year_id, source, as_of)` first. `service_role` only.
  - `public.publish_team_stat_snapshot(p_snapshot_id uuid, p_final boolean default false) returns void` - `service_role` only.
  - Policies: `team_stat_snapshots_select_published` (`status = 'published'`), `team_season_stats_select_published` (`exists` published snapshot); revoke insert, update, delete from anon, authenticated on both.
  - Test helper (in file 29, inside the transaction): a SQL function `pg_temp.stats_payload(p_year int, p_team_ids uuid[], p_as_of text default '2026-03-15')` returning a valid payload with fixed in-range values, so each raise test changes one thing with `jsonb_set` / `#-`.

- [ ] **Step 1: Write the failing tests** (append to 29; bump `plan`):
  - Checks: rows with `three_point_pct` 0, 1 and 45, `rpi_rank` 0 and 501, `possessions` 39.9 are rejected (`throws_ok ... '23514'`).
  - Ingest happy path as service_role returns an id; snapshot is `draft`, not final, `published_at` null; row count = teams in payload.
  - Each raise (`throws_ok ..., '22023'`): unknown year; missing `source`; `source = 'espn'`; missing `as_of`; missing `teams`; empty `teams`; duplicate `team_id`; a team of another year; missing stat key; unknown top-level key (`"yaer"`); unknown team key (`"three_pt_pct"`); **Review Focus 4:** `possessions` as `"69.1"` and `rpi_rank` as `"178"`.
  - Re-ingest of the same `(year, source, as_of)` replaces the draft (one draft, new id, old id gone).
  - Publish: complete snapshot publishes (`status`, `published_at` set); incomplete (a year team missing) raises; publishing a published one raises; `p_final` twice for the same year raises; unknown id raises.
  - **Review Focus 5:** after publishing, ingest the same `(year, source, as_of)` -> new draft exists, published snapshot and its row count unchanged.
  - RLS: as anon and as authenticated, `select count(*)` sees the published snapshot and its rows, never the draft or its rows; `insert`/`update`/`delete` on both tables and on `programs` throw `42501`.
  - Privileges: execute on both functions false for anon/authenticated, true for service_role.
  - Test 22: add `programs`, `team_stat_snapshots`, `team_season_stats` to a new assertion that anon/authenticated have no INSERT/UPDATE/DELETE table or column privilege (same query shape as its trigger-table check).
- [ ] **Step 2: Run** `npx supabase db reset; npx supabase test db` - Expected: new assertions FAIL.
- [ ] **Step 3: Append the migration part 2.**
- [ ] **Step 4: Run** `npx supabase db reset; npx supabase test db` - Expected: all PASS.
- [ ] **Step 5: Commit** `feat: add team stat snapshots with ingest and publish functions`

### Task 6: Generated types, models, rules doc

**Files:**
- Modify: `types/database.ts` (generated), `models/appStatsData/index.ts`, `tests/unit/models/databaseTypes.test.ts`, `.claude/rules/database.md`
- Create: `models/appStatsData/ProgramSupabase.ts`, `TeamStatSnapshotSupabase.ts`, `TeamSeasonStatsSupabase.ts`

**Interfaces:**
- Produces: `ProgramSupabase = Tables<"programs">`, `TeamStatSnapshotSupabase = Tables<"team_stat_snapshots">`, `TeamSeasonStatsSupabase = Tables<"team_season_stats">` (same shape as `TeamSupabase.ts`), exported from the barrel.

- [ ] **Step 1: Write the failing test lines** in `databaseTypes.test.ts` "table models are the generated Row types": three `expectTypeOf<M.X>().toEqualTypeOf<Tables<"...">>()`.
- [ ] **Step 2: Run** `npx tsc --noEmit` - Expected: FAIL (tables/models unknown).
- [ ] **Step 3:** `npm run db:types`; add the three model files and barrel exports.
- [ ] **Step 4: Run** `npm run db:types:check`, `npx tsc --noEmit`, `npx vitest run`, `npm run lint` - Expected: PASS.
- [ ] **Step 5:** Add to `.claude/rules/database.md` (Schema and migrations): the three tables and their RLS (published-only reads, no client writes, no change-tracking triggers), the four functions with their grants, that `link_team_programs` must be run (service role) after any script inserts `teams` rows until step 2, and that test 29 covers them. Add `programs`, `team_stat_snapshots`, `team_season_stats` to the Tables list.
- [ ] **Step 6: Commit** `chore: regenerate database types for the team stats schema`

### Task 7: PR, preview measurement, docs

**Files:**
- Modify: `docs/DIAGNOSIS.md` (finding 57), `docs/TEAM-STATS-PIPELINE.md` (step 0 row + "Step 0 measurement" note)

- [ ] **Step 1:** `superpowers:verification-before-completion`: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npx supabase test db`, `npm run db:types:check`, `npm run e2e` - all green, outputs read.
- [ ] **Step 2:** Push, open the PR (body: summary, hosted writes on merge - 32 conference keys, 363 programs, all `teams` linked, one stats rebuild - and test plan).
- [ ] **Step 3:** On the Vercel preview (real backend; previews don't save), 5 cold and 5 warm runs of select year -> Start -> season screen at 1280x800 with the Playwright browser tools. Cold = first request after >= 10 min idle or a fresh deployment; if that can't be produced, record which runs were cold. Per run record each request's `Server-Timing`, its network time, and click-to-season-screen time. If the preview can't be reached, ask the owner to read the headers in devtools.
- [ ] **Step 4:** Write median and worst per phase into finding 57 and a "Step 0 measurement" note in the roadmap, with one line on whether Firebase (`stats`) is the slow part. Commit `docs: record the step 0 Start timing`, push.
- [ ] **Step 5:** Tell the owner the hosted writes the merge will make, then hand off to `merge-pr-after-ci` when the owner says to merge.
