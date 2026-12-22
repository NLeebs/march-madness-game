# Team stats step 1c Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app reads team stats only from Supabase (cached per published snapshot), the field token names the snapshot, the years list comes from Supabase, at-large bids follow each year's conferences, and Firebase is removed.

**Architecture:** `TeamStatsRepository` (anon client) reads `team_stat_snapshots` / `team_season_stats`; a use case `getTeamStatistics` resolves the snapshot (latest published, or the token's) and loads its `ConferenceMap` through `unstable_cache` keyed by snapshot id. `selectTournamentField` derives the at-large count from the conferences it is given. Firebase code, scripts and package go last, once nothing imports them.

**Tech Stack:** Next.js 16 route handlers, `unstable_cache`, Supabase JS (PostgREST), zod 4, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-team-stats-step1c-design.md`

## Global Constraints

- Branch `feat/team-stats-step1c`, one PR. Conventional commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No migration, no hosted writes. Read-only hosted checks only.
- TDD: failing test first, watched failing for the right reason.
- `strict` TypeScript: no `any`, `as any`, `@ts-ignore`; `!` only on invariants.
- Draw-order pins (`tests/game/draworder/`) and statistical checks must pass **unchanged**; never run `-u`.
- Stats reads use `createSupabaseAnonClient()` (never cookies) so they can be cached.
- The browser-facing responses of `/api/team-statistics/[yearId]`, `/api/season`, `/api/years` keep their shapes.
- `FIELD_TOKEN_MAX_AGE_MS` stays 24 h; v1 tokens (no `snapshotId`) keep verifying.
- Repository errors: `throw new Error("Failed to <verb> ...: " + error.message)`.
- Run tests with `npx vitest run <path>`; full checks `npx vitest run`, `npx tsc --noEmit`, `npm run lint`.

## Review Focus

1. A years row with no published snapshot (the January 1 cron creates the 2027 row before any stats exist): hidden by `/api/years`, and `POST /api/season` for it is a 400, not a 500. -> tests in Tasks 4 and 5.
2. A player mid-game across the deploy holds a v1 token: the tournament still plays, on the year's latest snapshot. -> tests in Tasks 3 and 4.
3. A 32-conference year (2023, 2024) end to end: the season's token verifies and the tournament accepts the field (60 + 4 + 4). -> test in Task 4 (`playSeason` with a 32-conference league).
4. A failed or empty stats load is never cached: zero rows throws inside the cached function. -> tests in Tasks 2 and 4.
5. A token's snapshot that belongs to another year (or no longer exists) is a 400, not stats from the wrong year. -> test in Task 4.

---

### Task 1: At-large bids follow the year's conferences

**Files:**
- Modify: `src/functions/regularSeason/selectTournamentField.ts`, `src/constants/CONSTANTS.ts` (remove `NUMBER_OF_AT_LARGE_TEAMS` and the `numberOfConferences` import)
- Modify tests: `tests/unit/functions/selectTournamentField.test.ts`, `tests/game/selectionSunday.test.tsx`, `tests/game/infrastructure.test.ts`
- Create: `tests/factories/splitConference.ts` (exported from `tests/factories/index.ts`)

**Interfaces:**
- Produces: `atLargeBids(conferenceCount: number): number` exported from `selectTournamentField.ts` (and the `@/src/functions` barrel) = `NUMBER_OF_TOURNAMENT_TEAMS - conferenceCount`. `splitConference(league: League, conference: string): League` returns a deep copy where `conference`'s teams are split into two conferences (`<conference>`, `<conference>b`, second half of its team list), in `teamStats` and `conferenceArrays`; `teamArray` unchanged.

- [ ] **Step 1: Write failing tests** in `selectTournamentField.test.ts`:

```ts
describe("at-large bids follow the conferences", () => {
  it("with 32 conferences: 60 in the field, 4 + 4 play-ins, every champion in", () => {
    const l32 = splitConference(buildLeague(), "conf01");
    expect(Object.keys(l32.conferenceArrays)).toHaveLength(32);
    const r = selectTournamentField(buildRecords(l32, (t, i) => ({ wins: 10, score: 1000 - i })), l32.conferenceArrays);
    expect(r.field).toHaveLength(60);
    expect(r.elevenSeedPlayins).toHaveLength(4);
    expect(r.sixteenSeedPlayins).toHaveLength(4);
    const everyone = [...r.field, ...r.elevenSeedPlayins, ...r.sixteenSeedPlayins];
    expect(new Set(everyone).size).toBe(68);
    for (const c of r.conferenceChampions) expect(everyone).toContain(c);
  });
  it("atLargeBids is 68 minus the conference count", () => {
    expect(atLargeBids(31)).toBe(37);
    expect(atLargeBids(32)).toBe(36);
  });
  it("throws GameDataError when conferences leave fewer than 4 at-large bids", () => {
    // 65 two-team conferences -> 3 at-large bids
    expect(() => selectTournamentField(records65, arrays65)).toThrow(GameDataError);
  });
  it("throws GameDataError with fewer conferences than the 4 champion play-ins", () => { /* 3 conferences */ });
});
```

Replace `K = NUMBER_OF_AT_LARGE_TEAMS` with `K = atLargeBids(N)`; the error-details expectation at line ~217 becomes `atLargeSpots: atLargeBids(N)`. In `selectionSunday.test.tsx` use `atLargeBids(Object.keys(league.conferenceArrays).length)`. In `infrastructure.test.ts` drop the `numberOfConferences` import; assert `Object.keys(league.teamStats).length` is 31 and `atLargeBids(31)` is 37.

- [ ] **Step 2: Run** `npx vitest run tests/unit/functions/selectTournamentField.test.ts` - Expected: FAIL (`atLargeBids` not exported; 32-conference field has 61).

- [ ] **Step 3: Implement.** `selectTournamentField` computes `const bids = atLargeBids(conferences.length)` and uses it wherever `NUMBER_OF_AT_LARGE_TEAMS` was. `validateInputs` adds, before the non-champions check: `bids < NUMBER_OF_AT_LARGE_TEAMS_PLAYINS` -> `GameDataError("Too many conferences for the at-large play-ins", { conferences, atLargeBids })`; `conferences.length < NUMBER_OF_CONF_CHAMP_PLAYINS` -> `GameDataError("Too few conferences for the champion play-ins", { conferences })` (`conferences` = count). Update the JSDoc. Remove the constant and import from `CONSTANTS.ts`.

- [ ] **Step 4: Run** `npx vitest run tests/unit/functions tests/game` - Expected: PASS, no snapshot written or obsolete.

- [ ] **Step 5: Commit** `fix: at-large bids follow the year's conference count`

---

### Task 2: TeamStatsRepository reads Supabase

**Files:**
- Create: `infrastructure/db/readAllPages.ts` (moved from `scripts/stats/lib/pages.ts`; `scripts/stats/backfillFromFirebase.ts` imports the new path until Task 6 deletes it), `models/teamData/TeamSeasonStatsRow.ts`
- Modify: `infrastructure/db/TeamStatsRepository.ts`, `application/mappers/mapTeamSeasonStatsToConferenceMap.ts` (imports the row type and select from models, re-exports nothing), `models/teamData/index.ts`, `tests/unit/models/databaseTypes.test.ts`, `tests/unit/mappers/mapTeamSeasonStatsToConferenceMap.test.ts` (import paths)
- Test: `tests/unit/infrastructure/teamStatsRepository.test.ts`, `tests/unit/infrastructure/readAllPages.test.ts`

**Interfaces:**
- Produces (`models/teamData`): `TEAM_SEASON_STATS_SELECT`, `type TeamSeasonStatsRow` (moved unchanged; keeps the models layer below infrastructure).
- Produces (`TeamStatsRepository`, `constructor(private readonly supabase: SupabaseClient<Database> = createSupabaseAnonClient())`):
  - `getLatestPublishedSnapshotId(yearId: string): Promise<string | null>` - `from("team_stat_snapshots").select("id").eq("year_id", yearId).eq("status", "published").order("published_at", { ascending: false }).limit(1).maybeSingle()`.
  - `getPublishedSnapshot(snapshotId: string): Promise<{ id: string; yearId: string } | null>` - `select("id, year_id").eq("id", snapshotId).eq("status", "published").maybeSingle()`.
  - `getSnapshotStatsRows(snapshotId: string): Promise<TeamSeasonStatsRow[]>` - `readAllPages` over `from("team_season_stats").select(TEAM_SEASON_STATS_SELECT).eq("snapshot_id", id).order("team_id").range(from, to)`; zero rows -> `GameDataError("Published snapshot has no stats rows", { snapshotId })`.
  - `getYearIdsWithPublishedSnapshot(): Promise<string[]>` - `select("year_id").eq("status", "published")`, distinct ids.
  - The Firebase methods `getYears` / `getTeamStatsByYearId` stay until Task 6.
- `readAllPages` keeps its signature; its error message becomes `"Failed to read rows: " + message`.

- [ ] **Step 1: Write failing tests** (mocked client chain, as `tournamentRepositoryYears.test.ts` does): each method's filters/order (assert `eq` called with `("status","published")`, `order("published_at",{ascending:false})`), `null` when no row, `"Failed to ..."` on error, `getSnapshotStatsRows` reads a second page when the first is full (page size 1000) and throws `GameDataError` on zero rows, `getYearIdsWithPublishedSnapshot` dedupes `[{year_id:"a"},{year_id:"a"},{year_id:"b"}]` -> `["a","b"]`; default constructor uses `createSupabaseAnonClient` (mocked).
- [ ] **Step 2: Run** `npx vitest run tests/unit/infrastructure/teamStatsRepository.test.ts tests/unit/infrastructure/readAllPages.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement** the methods and the moves above.
- [ ] **Step 4: Run** those tests plus `tests/unit/models tests/unit/mappers tests/unit/scripts` and `npx tsc --noEmit` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: read team stats snapshots from Supabase`

---

### Task 3: Field token v2 carries the snapshot id

**Files:**
- Modify: `utils/api/fieldToken.ts`, `e2e/support/fakeBackend.ts` (signs `snapshotId: FAKE_SNAPSHOT_ID`, a fixed guid exported from the fake backend's constants), callers of `signFieldToken` in tests (`tests/unit/useCases/tournament/playTournament.test.ts`, `tests/unit/e2e/simulationRequest.test.ts`) gain a `snapshotId`
- Test: `tests/unit/api/fieldToken.test.ts`

**Interfaces:**
- Produces: `FieldClaims { yearId: string; snapshotId: string; field: TournamentField }`; `VerifiedField { yearId: string; snapshotId: string | undefined; field: TournamentField; issuedAt: number }`. `signFieldToken` writes `{ v: 2, yearId, snapshotId, field, iat }`; `PayloadSchema` = `z.discriminatedUnion("v", [v1 (today's), v2 (+ snapshotId: z.guid())])`, both `.strict()`.

- [ ] **Step 1: Write failing tests:** v2 round trip returns `snapshotId`; a hand-built v1 token (payload `{v:1,yearId,field,iat}` signed with the test secret via `createHmac`) verifies with `snapshotId: undefined`; a v2 payload without `snapshotId` or with a non-guid one -> `FIELD_TOKEN_INVALID`; a v1 payload carrying `snapshotId` -> invalid (strict); existing tamper/expiry tests unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/unit/api/fieldToken.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement** `fieldToken.ts` and the fake backend's `snapshotId`. Create `tests/helpers/signV1FieldToken.ts`: `signV1FieldToken({ yearId, field }, secret, now = Date.now()): string` building the old payload with `createHmac` (used here and in Task 4). `PlaySeason.ts` does not type-check until Task 4 gives it a snapshot id, so **Tasks 3 and 4 share one commit** (Task 4 Step 5).
- [ ] **Step 4: Run** `npx vitest run tests/unit/api/fieldToken.test.ts` - Expected: PASS (`tsc` stays red in `PlaySeason.ts` until Task 4).

---

### Task 4: getTeamStatistics use case with a per-snapshot cache; season, tournament and stats route switch

**Files:**
- Create: `application/useCases/team/GetTeamStatistics.ts`, `application/useCases/team/loadSnapshotStats.ts`
- Delete: `application/useCases/team/GetTeamStatisticsByYearId.ts`, `tests/unit/useCases/team/getTeamStatisticsByYearId.test.ts`
- Modify: `application/useCases/team/index.ts`, `application/useCases/season/PlaySeason.ts`, `application/useCases/tournament/PlayTournament.ts`, `app/api/team-statistics/[yearId]/route.ts`, `src/hooks/useTeamStatistics.ts` (type the response as `ConferenceMap` / `ResultOf<typeof getTeamStatistics>["stats"]`)
- Test: `tests/unit/useCases/team/getTeamStatistics.test.ts`, `tests/unit/useCases/team/loadSnapshotStats.test.ts`, `tests/unit/useCases/season/playSeason.test.ts`, `tests/unit/useCases/tournament/playTournament.test.ts`, `tests/integration/teamStatistics.test.ts`

**Interfaces:**
- Consumes: Task 2 repository methods; Task 3 `FieldClaims` / `VerifiedField`.
- Produces:
  - `loadSnapshotStats(snapshotId: string): Promise<{ yearId: string; stats: ConferenceMap }>` = `unstable_cache(fn, ["team-stats-snapshot", "v1", snapshotId], { revalidate: false })()` where `fn` creates `new TeamStatsRepository(createSupabaseAnonClient())`, reads `getPublishedSnapshot` (null -> `ValidationError("Unknown team stats snapshot")`), then `getSnapshotStatsRows` -> `mapTeamSeasonStatsToConferenceMap`.
  - `getTeamStatistics({ yearId, snapshotId }: { yearId: string; snapshotId?: string }, timing = noServerTiming): Promise<{ snapshotId: string; stats: ConferenceMap }>`: without `snapshotId`, `timing.time("snapshot", repo.getLatestPublishedSnapshotId)`; `null` -> `ValidationError("No published team stats for year " + yearId)`. Then `timing.time("stats", () => loadSnapshotStats(id))`; `loaded.yearId !== yearId` -> `ValidationError("Team stats snapshot does not belong to year " + yearId)`.
  - `playSeason` signs `{ yearId, snapshotId, field }` with the resolved snapshot id. `playTournament` calls `getTeamStatistics({ yearId, snapshotId }, timing)` with the token's values (undefined for v1). The stats route returns `stats` only.

- [ ] **Step 1: Write failing tests.**
  - `loadSnapshotStats` (mock `next/cache` with the pass-through recorder from `tests/integration/years.test.ts`, mock the repository): cache key `["team-stats-snapshot","v1",id]` and `{ revalidate: false }`; unknown snapshot -> `ValidationError`; zero-rows `GameDataError` propagates (not swallowed); mapped stats returned with `yearId`.
  - `getTeamStatistics` (mock repository + `loadSnapshotStats`): latest snapshot used when none given; given snapshot skips the lookup; no published snapshot -> `ValidationError`; wrong-year snapshot -> `ValidationError`; timing labels "snapshot" and "stats".
  - `playSeason`: mock `getTeamStatistics` -> `{ snapshotId: SNAP, stats }`; `verifyFieldToken(result.fieldToken).snapshotId === SNAP`; **32-conference league** (`splitConference(buildLeague(), "conf01").teamStats`) produces a token that verifies (60 main-field teams); a `ValidationError` from `getTeamStatistics` (no snapshot) surfaces as `ValidationError`.
  - `playTournament`: v2 token -> `getTeamStatistics` called with `({ yearId: YEAR_ID, snapshotId: SNAP }, timing)`; hand-built v1 token -> called with `snapshotId: undefined` and the game plays.
  - `tests/integration/teamStatistics.test.ts`: route returns the `stats` object only (body deep-equals the `ConferenceMap`), errors via `handleApiError`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/useCases tests/integration/teamStatistics.test.ts tests/integration/season.test.ts tests/integration/bracketSimulation.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement** the two modules, switch the three callers, export `getTeamStatistics` from the team barrel, delete the old use case and its test.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit` - Expected: PASS (whole suite: the e2e unit tests use the new `signFieldToken`).
- [ ] **Step 5: Commit** Tasks 3 + 4 together: `feat: cache stats per snapshot and name the snapshot in the field token`

---

### Task 5: Years from Supabase only

**Files:**
- Modify: `application/useCases/tournament/GetYears.ts`, `app/api/years/route.ts` (comment only)
- Test: `tests/unit/useCases/tournament/getYears.test.ts`

**Interfaces:**
- Consumes: `TeamStatsRepository.getYearIdsWithPublishedSnapshot()` (Task 2), constructed with the same anon client as `TournamentRepository`.
- Produces: `getYears()` unchanged signature; returns `years` (oldest first) whose `id` is in the published-snapshot ids.

- [ ] **Step 1: Write failing tests:** years `[2025, 2026, 2027]` with published ids for 2025 and 2026 -> 2025, 2026 (2027 hidden, the January 1 cron case); both repositories built with the anon client; when both loads fail, the `years` error is the one thrown; the mock no longer has Firebase `getYears`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/useCases/tournament/getYears.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement** (`Promise.allSettled`, filter by id).
- [ ] **Step 4: Run** `npx vitest run tests/unit/useCases/tournament tests/integration/years.test.ts` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: list years that have published team stats`

---

### Task 6: Remove Firebase; docs

**Files:**
- Delete: `src/firebase/`, `src/functions/teamStatsData/getTeamStatData.ts` (+ barrel line), `src/components/Add-To-Firebase/` (+ `export * from "./Add-To-Firebase"` in `src/components/index.ts`), `models/teamData/FirebaseSnapshot.ts` (+ export), `scripts/data-scraping/`, `data_scraping/`, `scripts/migrations/firebaseToSupabaseTeamMigration.mjs`, `scripts/stats/`, `tests/unit/scripts/stats/`; Firebase methods and import in `TeamStatsRepository`.
- Modify: `package.json` (remove `firebase`, `stats:backfill-firebase`, `migrate:teams-firebase-to-supabase`; `npm uninstall firebase` updates the lockfile), `tsconfig.json` / `eslint.config.mjs` Firebase-only entries if any, `src/functions/teamStatsData/requirePlayableStats.ts` comment if it names Firebase.
- Docs: `CLAUDE.md` (env list: drop `NEXT_PUBLIC_FIREBASE_*`; architecture "Server data" unchanged; Legacy section: remove the Firebase/scraper lines), `README.md` (stack, env table, local-stack note: "a local database has no team stats until the stats pipeline lands; develop against the hosted project"), `.claude/rules/database.md` (backfill section -> one history line; drop "app still reads Firebase"; local-dev line as in README), `docs/TEAM-STATS-PIPELINE.md` ("How it works today" -> Supabase; step 1c marked done with PR number left as `#__`; step 8 adds "stop accepting v1 field tokens"; step 5 note that `data_scrape.md` is already gone), `docs/DIAGNOSIS.md` (finding 62 fixed in step 1c; finding 57's Firebase note updated). The 2023/2024 at-large fix is recorded in the roadmap's step 1c row, not DIAGNOSIS.

- [ ] **Step 1: Check nothing app-side still imports Firebase:** delete, then `grep -rniE "firebase" --include=*.{ts,tsx,mts,mjs,json} . --exclude-dir=node_modules --exclude-dir=.next` - Expected: no matches (docs are checked by hand in the docs commit).
- [ ] **Step 2: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build` - Expected: all pass; the build has no `NEXT_PUBLIC_FIREBASE_*` references.
- [ ] **Step 3: Commit** code removal `refactor: remove Firebase from the app, scripts and dependencies`, then docs `docs: team stats step 1c`.

---

### Task 7: Verification and preview check

- [ ] **Step 1:** `superpowers:verification-before-completion`: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run e2e` - all green; quote the counts.
- [ ] **Step 2:** Push the branch, open the PR (body: deliberate gameplay fix for 32-conference years; no pins moved; v1 token window; owner actions after merge: remove `NEXT_PUBLIC_FIREBASE_*` from Vercel and `.env`/`.env.local`, shut down the Firebase project after a soak).
- [ ] **Step 3:** On the Vercel preview (real backend, no saves): Start screen lists 2023-2026; play each year through to the recap (2023 and 2024 must reach the recap); record `Server-Timing` for `/api/season` and `/api/team-statistics` cold and warm; add the numbers to `docs/TEAM-STATS-PIPELINE.md` (step 0 table, "after 1c") and commit.
