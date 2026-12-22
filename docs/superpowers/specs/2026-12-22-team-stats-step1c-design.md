# Team stats pipeline - step 1c: read stats from Supabase, remove Firebase, at-large bids per year

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 1c). Builds on step 1a (PR #45: schema, RLS, `team_stat_snapshots`, `team_season_stats`) and step 1b (PR #46: four final published snapshots 2023-2026, `mapTeamSeasonStatsToConferenceMap`, parity equal for every year). One branch (`feat/team-stats-step1c`), one PR.

## Intent

The app reads team stats only from Supabase, and Firebase is gone from the app, the scripts, `package.json` and the env. Players see the same game. Each published snapshot is cached on the server, so the stats aren't re-read from the database for every game (free-plan egress) and the slow first read from a cold Firebase connection disappears.

Folded in at the owner's request (2026-12-22): **the number of at-large bids follows the year's conferences.** Today `NUMBER_OF_AT_LARGE_TEAMS` is `68 - numberOfConferences`, and `numberOfConferences` counts the old scraper's non-empty conference files (31; `pac12.ts` is empty). Deleting the scraper would break it, and it is already wrong for some years: realignment changes the number of automatic bids (the Pac-12 had one in 2023-2024, lost it in 2025, and is back in 2026-27).

## Facts this design rests on (checked read-only, 2026-12-22)

- Hosted published snapshots: 2023 and 2024 have 32 conferences (with `pac12`) and 360 teams; 2025 and 2026 have 31 conferences and 363 teams. One final published snapshot per year.
- `selectTournamentField` gives one automatic bid per conference, sends the 4 lowest-scoring champions to the 16-seed play-ins, and fills `NUMBER_OF_AT_LARGE_TEAMS` (37) at-large bids, the last 4 to the 11-seed play-ins. With 32 conferences the main field is 28 + 33 = 61 teams (69 in all). `PayloadSchema` in `utils/api/fieldToken.ts` requires exactly 60, so **2023 and 2024 tournaments are rejected today** (400, field invalid). Consistent with that, no 2023 or 2024 bracket has been saved since March 2026, while 2026 brackets were saved up to 2026-12-16. The server has played the tournament since step 9 (November 2026); before that, the browser probably played a 69-team field without anyone noticing.
- `NUMBER_OF_AT_LARGE_TEAMS` is used in `selectTournamentField.ts` and two tests (`tests/game/selectionSunday.test.tsx`, `tests/unit/functions/selectTournamentField.test.ts`), which switch to `68 - the fixture's conference count`; `numberOfConferences` only in `CONSTANTS.ts` and `tests/game/infrastructure.test.ts`. The engine fixture (`tests/factories/league.factory.ts`) has 31 conferences.
- Stats readers today: `getTeamStatisticsByYearId(yearId)` (looks up the year number, then reads the Firebase document) is used by `/api/team-statistics/[yearId]` (Start screen), `playSeason` (`POST /api/season`) and `playTournament` (`POST /api/bracket/simulation`). `getYears` intersects Supabase `years` with the Firebase document ids. `/api/years` is cached for an hour (`unstable_cache` + `s-maxage`).
- RLS lets `anon` read published snapshots and their stats rows. `createSupabaseAnonClient()` (no cookies) is how public reference data is read so it can be cached (`years`, `rounds`).
- A year's stats are about 224 KB as JSON (363 rows), under PostgREST's default 1,000-row cap and the Next.js data cache's 2 MB per entry limit.
- `src/functions` barrel pulls in Firebase through `getTeamStatData` (DIAGNOSIS notes imports that avoid the barrel for that reason).

## Goals

1. `TeamStatsRepository` reads Supabase: the latest published snapshot of a year, and a snapshot's stats as a `ConferenceMap` (through `mapTeamSeasonStatsToConferenceMap`, proven equal to Firebase in step 1b).
2. Stats are cached per snapshot id on the server; a published snapshot never changes, so the entry never needs to expire.
3. The field token carries the snapshot id; `playTournament` plays with exactly the stats the season was played with, even if a newer snapshot is published in between (needed from step 6 on).
4. `getYears` uses Supabase only: years that have a published snapshot (closes P11 / DIAGNOSIS finding 62).
5. At-large bids = `68 - number of conferences in the year's data`; 2023 and 2024 become playable again; 31-conference years play exactly as before.
6. Firebase removed: code, scripts, the `firebase` package, `NEXT_PUBLIC_FIREBASE_*`, and the docs that mention it.

## Non-goals

- Loading new seasons (steps 2-5; until then no new season can be loaded, accepted in the roadmap), the 2027 Pac-12 data, snapshot pruning, "stats as of" on the Start screen (step 6).
- Changing the E2E fake backend (it fakes `/api`, so it is unaffected) or what the API routes return to the browser.
- Shutting down the Firebase project or removing Vercel env vars: the owner does that after a soak (listed in the PR).
- Any migration. No schema change is needed.

## Anti-goals

- A 31-conference year playing differently (any change to the engine's draw-order pins or statistical checks).
- A player in the middle of a game when this deploys getting the crash screen.
- Stats read from the database on every game (egress), or a cached entry that could ever hold anything but one published snapshot.
- Session cookies on cached responses.

## Approaches considered (owner picked the first for the at-large bids, 2026-12-22)

At-large bids:
- **A. Derive from the year's data (chosen).** `selectTournamentField` already gets `conferenceArrays` for the year, so the bid count is `NUMBER_OF_TOURNAMENT_TEAMS - Object.keys(conferenceArrays).length`. No new data; follows realignment automatically.
- B. Fixed 31 (my first proposal): keeps today's behaviour, so 2023-2024 stay broken and the 2027 Pac-12 breaks again. Rejected by the owner.
- C. Store the count per year in the database: extra data to keep in step with the conference list it can be derived from.

Fold into 1c or ship separately: owner chose fold into 1c.

Stats reads:
- **Anon client + cache per snapshot (chosen).** Stats are public reference data (RLS: published only), read the same way as `years` and `rounds`. The roadmap's "session client" is changed for this reason: `unstable_cache` cannot read cookies, and per-user reads would bypass the cache.
- Session client, no cache: every game reads about 224 KB twice (season and tournament) plus once for the Start screen; the roadmap's egress estimate rules it out.

## Design

### At-large bids (`src/functions/regularSeason/selectTournamentField.ts`)

- Remove `NUMBER_OF_AT_LARGE_TEAMS` from `src/constants/CONSTANTS.ts` (and the `numberOfConferences` import). In `selectTournamentField`, `atLargeBids = NUMBER_OF_TOURNAMENT_TEAMS - conferences.length`.
- `validateInputs` additionally throws `GameDataError` (with `{ conferences, atLargeBids }`) when the conferences leave fewer at-large bids than `NUMBER_OF_AT_LARGE_TEAMS_PLAYINS`, or there are fewer conferences than `NUMBER_OF_CONF_CHAMP_PLAYINS`. The existing "not enough non-champions" check uses `atLargeBids`.
- Result for any conference count: main field 60, 4 + 4 play-ins, 68 teams.
- TDD: first a failing fixed-contract test with 32 conferences (field 60, play-ins 4 + 4, every champion in), plus the 31-conference expectations unchanged. `tests/game/infrastructure.test.ts` loses its `numberOfConferences` assertions (or asserts against the fixture's own conference count). Draw-order pins and statistical checks must pass without `-u`: a 31-conference league plays identically. The PR calls this out as a deliberate gameplay fix for 32-conference years.
- Check while building that nothing else assumes 31 conferences or 37 at-large bids (seeding takes the 60 + 8 field; the browser replays the server's selection).

### Reading stats (`infrastructure/db/TeamStatsRepository.ts`)

Constructor takes a Supabase client, like `TournamentRepository`; callers pass `createSupabaseAnonClient()`.

- `getLatestPublishedSnapshotId(yearId): Promise<string | null>`: `team_stat_snapshots` where `year_id` and `status = 'published'`, ordered by `published_at desc`, limit 1 (the `team_stat_snapshots_latest_published` index).
- `getSnapshot(snapshotId): Promise<{ yearId } | null>` if the builder needs it for the check below (may be folded into the stats read).
- `getConferenceMapBySnapshotId(snapshotId): Promise<ConferenceMap>`: `team_season_stats` with `TEAM_SEASON_STATS_SELECT`, `eq("snapshot_id")`, ordered by `team_id`, read in pages (move `scripts/stats/lib/pages.ts`'s `readAllPages` into `infrastructure/db/`, since `scripts/stats` is deleted), then `mapTeamSeasonStatsToConferenceMap`. Zero rows is an error (`GameDataError`: a published snapshot is never empty).
- `getYearIdsWithPublishedSnapshot(): Promise<string[]>`: distinct `year_id` of published snapshots.
- Supabase errors throw `new Error("Failed to ...: " + error.message)` as the other repositories do.

### Use case and cache (`application/useCases/team/`)

- `getTeamStatistics({ yearId, snapshotId? }, timing)` returns `{ snapshotId, stats: ConferenceMap }`:
  - no `snapshotId`: look up the year's latest published snapshot (`timing` "snapshot"); none -> `ValidationError` ("No published team stats for year ...") so an unknown or unloaded year is a 400 like other unknown-year errors;
  - with `snapshotId`: use it as given (it comes from a signed token), but the loaded snapshot must belong to `yearId`, else `ValidationError`;
  - stats come through `unstable_cache(load, ["team-stats", snapshotId], { revalidate: false })` (`timing` "stats"). Builder's call where the cached wrapper lives (a small module in `application/useCases/team/`); it must create the anon client inside the cached function, never read cookies.
- `getTeamStatisticsByYearId` is replaced by `getTeamStatistics` (no separate year-number lookup any more, one query fewer). `/api/team-statistics/[yearId]` returns `stats` only, so the browser and `useTeamStatistics` are unchanged.
- The latest-snapshot lookup is not cached (one tiny indexed query; a new publish shows up at once from step 6 on).

### Field token (`utils/api/fieldToken.ts`)

- Payload `v: 2` adds `snapshotId: z.guid()`; `signFieldToken` takes `{ yearId, snapshotId, field }`; `verifyFieldToken` returns `snapshotId`.
- Tokens issued by the old deployment (`v: 1`, no `snapshotId`) stay valid for their 24 hours and verify with `snapshotId: undefined`; `playTournament` then uses the year's latest published snapshot, which is what v1 games were played with (one snapshot per year today). v1 acceptance is removed in step 8's clean-up (noted in the roadmap); a test pins that v1 still verifies.
- `playSeason` signs the `snapshotId` it played with; `playTournament` passes the token's `snapshotId` to `getTeamStatistics`. The season response shape (`yearId`, `fieldToken`) is unchanged.

### Years (`application/useCases/tournament/GetYears.ts`)

`years` (anon client, as today) filtered to ids in `getYearIdsWithPublishedSnapshot()`, both read in parallel with `Promise.allSettled`, Supabase `years` error reported first as today. `/api/years` keeps its one-hour cache; its comment drops Firebase.

### Removing Firebase

Delete:
- `src/firebase/`, `src/functions/teamStatsData/getTeamStatData.ts` (and its barrel export), `src/components/Add-To-Firebase/` (and `export * from "./Add-To-Firebase"` in `src/components/index.ts`), `models/teamData/FirebaseSnapshot.ts` (and its export).
- The old scraper and copy step: `scripts/data-scraping/`, `data_scraping/` (Python, Flask, `data_scrape.md`), `scripts/migrations/firebaseToSupabaseTeamMigration.mjs` and its `migrate:teams-firebase-to-supabase` script.
- The step 1b backfill: `scripts/stats/` (its job is done; it cannot run without Firebase; git history keeps it), the `stats:backfill-firebase` script, `tests/unit/scripts/stats/`.
- The `firebase` package (`npm uninstall firebase`, lockfile updated); any Firebase-only tsconfig or eslint entries.
- Tests that mock Firebase are rewritten to mock the repository (`tests/integration/teamStatistics.test.ts`, `years.test.ts`, `tests/unit/useCases/team/getTeamStatisticsByYearId.test.ts` -> `getTeamStatistics.test.ts`, `getYears.test.ts`).

Docs: `CLAUDE.md` (env list, Legacy / ignore section, architecture mentions), `README.md` (stack, env table), `.claude/rules/database.md` (backfill section becomes one line of history; "app still reads Firebase" removed), `docs/TEAM-STATS-PIPELINE.md` (step 1c done, "How it works today", step 8 gains "drop v1 field tokens"), `docs/DIAGNOSIS.md` (finding 62 fixed; finding 57's Firebase part). The roadmap's step 5 still replaces `data_scrape.md` with a README section; with the file gone now, the README notes that loading a new season arrives with the pipeline.

Local development (owner's choice, 2026-12-22): with `scripts/stats/` gone nothing can put stats into a local database (the 1b `--seed-local` path read Firebase), so a fully local stack shows no playable year. Accepted until the pipeline (steps 2-5) can load a season locally; local development uses the hosted project, as `.env.local` already does. `README.md` (the local-stack note) and `.claude/rules/database.md` say so in one line each. No local seed is built.

Owner actions after merge (listed in the PR, not done by code): remove `NEXT_PUBLIC_FIREBASE_*` from Vercel and `.env`/`.env.local`; shut down the Firebase project after a soak.

### Tests (TDD throughout)

- Unit: `selectTournamentField` (above); `TeamStatsRepository` with a mocked client (query shape, paging, errors, zero rows); `getTeamStatistics` (latest vs given snapshot, wrong-year snapshot, no snapshot, cache key = snapshot id); `fieldToken` (v2 round trip, v1 still verifies, `snapshotId` required in v2, tampering); `playSeason` signs the snapshot id; `playTournament` loads the token's snapshot (and latest for v1); `getYears` filter.
- Integration: the three routes and `/api/years` with the use case mocked, as today.
- `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run e2e` all green. A Vercel preview check with the real backend: start each year 2023-2026, play through to the recap (previews don't save), and read the `Server-Timing` of `/api/season` and `/api/team-statistics` (step 0's re-measure; numbers go in the roadmap).

## Left to the builder

File and function names beyond those above; where the `unstable_cache` wrapper sits and whether its key carries a version; where the mapper is called (repository or use case, keeping dependencies pointing down); test layout; whether `getSnapshot` is a separate query; commit split (the at-large fix and the Firebase removal should be separate commits).
