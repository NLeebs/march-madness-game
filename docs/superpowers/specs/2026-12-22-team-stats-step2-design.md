# Team stats pipeline - step 2: CBBD client and team registry

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 2). Builds on step 1a (PR #45: `programs`, `teams.program_id`, `conferences.cbbd_conference_id`, snapshots), step 1b (PR #46: 2023-2026 loaded from Firebase) and step 1c (PR #47: the app reads Supabase only). One branch (`feat/team-stats-step2`), one PR.

## Intent

The pipeline gets its source and its team list. A typed client calls CollegeBasketballData.com (CBBD) safely within the free key's 1,000 calls a month, and `npm run stats:sync-teams -- --season N` keeps a season's teams and their conferences in step with CBBD, reporting every change instead of needing code edits (roadmap goal 3, findings P4, P5, P8). Players see nothing new in this step: no year gets a snapshot, so `getYears` lists the same years.

**Owner's decision (2026-12-22): from 2027 on, team details come from CBBD, not carried over from TeamRankings.** "If we are going to switch the data source, let's change the data source and not cross contaminate." For a season loaded from CBBD, each team's name, mascot and colours are CBBD's. The years 2023-2026 keep the TeamRankings-era rows they were played with.

## Facts this design rests on (checked 2026-12-22: hosted read-only, 3 CBBD calls, CBBD's OpenAPI spec v1.35 at `https://api.collegebasketballdata.com/api-docs.json`)

- **Key and quota:** `CBBD_API_KEY` is in `.env.local`. `GET /info` (no call cost) reports `tierName: Free`, `monthlyLimit: 1000`, `remainingCalls`, `usedCalls`, `resetAt` (the 1st of the month, UTC), `sharedPool: true` (shared with College Football Data). Auth is `Authorization: Bearer <key>`; without it the API answers 401 with a JSON `message`.
- **Season numbers match ours.** CBBD season 2026 = 2025-26 (31 conferences, no Pac-12); season 2027 = 2026-27 (32 conferences, Pac-12 back). Our year = CBBD season.
- **`GET /teams?season=N`** returns every Division I team of that season, each with its conference: 365 teams in 2026 and in 2027, all with a `conferenceId`. Per team: `id` (int, stable), `school`, `mascot`, `primaryColor` / `secondaryColor` (6-digit hex without `#`, nullable), `conferenceId`, `conference` (CBBD abbreviation), `logos` (CDN URLs), plus venue fields we don't use. School names are unique within a season. One call per season returns everything, so `/conferences/history` is not needed.
- **`GET /conferences`** returns 34 conferences: `id`, `name`, `abbreviation`, `shortName`. It includes `Pac-12`, `Indep.` (Division I independents) and `Great West`, which have no teams in 2026 or 2027 except the Pac-12 in 2027.
- **Hosted data:** years 2023-2026, each with one final published snapshot (`source = 'teamrankings'`), no 2027 `years` row (the January 1 job `stats.add_current_year()` creates it). 363 programs, 0 linked to CBBD; 32 conferences, 0 linked. Every program has a 2026 `teams` row, so 2026 alone links them all.
- **Matching our 2026 teams to CBBD 2026:** 331 of 363 names are identical. The other 32 are clear pairs (listed under "The link file"). CBBD also has two teams we don't: Le Moyne and New Haven (NEC), both moving up to Division I.
- **Details compared on the 331 exact matches:** mascot differs for 3; primary colour differs for 281 (median distance small, but about 1 in 10 is a different colour entirely, e.g. Iowa gold -> black, North Texas green -> white).
- **CBBD 2027 vs 2026:** 27 teams change conference (the Pac-12 re-forms with Boise State, Colorado State, Fresno State, Gonzaga, Oregon State, San Diego State, Texas State, Utah State, Washington State; the WAC, now called the UAC by CBBD, takes several ASUN and OVC schools; others move between the Big West, Big Sky, Mountain West, WCC, Horizon, SoCon, Sun Belt and CUSA). West Florida is new (ASUN); St. Francis (PA) is gone. No team renamed. Le Moyne has no primary colour. North Texas (#ffffff) and Charlotte (#ffffff) have a white primary colour.
- **What the app needs from a `teams` row** (`mapTeamSeasonStatsToConferenceMap`): `team_logo`, `mascot` and `primary_color` must be non-null or the mapper throws. Only the champion's primary colour is shown (the champion ribbon in `TournamentMatchup` and the recap dialog background in `TournamentRecapDialog`, under `ACCENT_COLOR` text).
- **Change tracking:** statement-level triggers on `teams` queue a full rebuild of every stats job on any write.
- **Cache rule from step 1c:** `loadSnapshotStats` caches a published snapshot with its joined `teams` / `conferences` columns; changing those columns for a year that has a published snapshot needs the cache key bumped.
- **Precedent for a pipeline script:** step 1b's `scripts/stats/backfillFromFirebase.ts` (deleted in 1c, in git history at `746cdb6^`): `tsx`, `dotenv`, dry run unless `--write`, `--local` (reads `npx supabase status -o env`), `--confirm-project <ref>` required for a hosted write, service-role `createClient`, `readAllPages`.

## Goals

1. A CBBD client that validates every response, retries transient failures, refuses to run when a run would leave fewer than 200 calls in the month, and never calls the API twice for the same request on the same day (on-disk cache).
2. `stats:sync-teams --season N`, dry run by default, that links our programs and conferences to CBBD ids and, for a season that is still open, creates and updates its `teams` rows from CBBD, all in one transaction.
3. A Markdown report of every change and problem, printed every run (step 6 puts the same text in the GitHub job summary).
4. Tests that never call CBBD: recorded fixtures for the client and the registry logic, pgTAP for the database function.

## Non-goals

- Stats, games, RPI (step 3), parity (step 4), snapshots from CBBD (step 5), the nightly workflow (step 6).
- Creating `years` rows or `tournament_scoring_rules` (step 7). Sync refuses a season with no `years` row.
- Logos: CBBD's logo URLs are not stored or shown. Logos stay self-hosted files; a new program gets no logo and is reported (step 7 adds placeholders and moves logos to `<program-slug>.png`).
- Renaming conferences. Conference names stay the owner's (shared by every year); CBBD's names are only reported.
- Any change to the app, the game engine or the E2E suite.

## Anti-goals

- Changing anything a player sees for 2023-2026: no update to their `teams` rows, so no cache-key bump and no change to saved brackets.
- A partial sync: a run that fails halfway must leave the database as it was.
- Spending the quota by accident: a crashed or repeated run on the same day must not re-call the API.
- A routine re-run that writes `teams` anyway (each write triggers a full stats rebuild).

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | The script computes the changes (pure TypeScript, unit-tested); one new `service_role` database function, `sync_season_teams(payload jsonb)`, applies them in one transaction. | One write path, as the roadmap's architect call 5 requires; atomic; pgTAP-tested like `ingest_team_stat_snapshot`. More SQL. |
| B | The script writes `programs`, `conferences` and `teams` directly with the service-role client, as step 1b did. | Less SQL, but several statements: a failure halfway leaves a partial sync. |
| C | Link existing programs to CBBD ids in a data migration (auto-applies on merge, no manual hosted write) plus approach A for seasons. | Hard-codes 363 CBBD ids in SQL; new programs still need A. Not worth a second mechanism. |

Owner approved A (2026-12-22).

## Design

### What we reuse (owner asked 2026-12-22: reuse as much existing infrastructure as possible)

Everything that talks to our own database goes through the patterns the app already uses; only the CBBD side is new, because nothing in the repo calls an outside API today.

| Need | Reused piece | How |
|---|---|---|
| Database reads and the write call | **Repository pattern** in `infrastructure/db/` | New `TeamRegistryRepository` there, built like `TeamStatsRepository`: `constructor(supabase = createSupabaseServiceRoleClient())` (injectable, so the CLI can pass the local or hosted client), typed `SupabaseClient<Database>`, `throw new Error("Failed to ...: " + error.message)`. Methods: read the year, whether it has a published snapshot, programs, conferences, the year's teams; call `sync_season_teams`. It joins `BracketPersistenceRepository` and `RateLimitRepository` as a service-role repository: pipeline-only, never imported by `app/`. |
| Service-role client | `infrastructure/db/supabaseServiceRole.ts` (`createSupabaseServiceRoleClient`, no `server-only`) | Hosted runs use it as is; `--local` builds the same kind of client from the local stack's credentials. |
| Paged reads (teams > 1,000 rows across years) | `infrastructure/db/readAllPages.ts` | As `TeamStatsRepository` does. |
| Row types | `types/database.ts` (generated) and the aliases in `models/appStatsData` (`TeamSupabase`, `ConferenceSupabase`) | No hand-written row types. |
| Repository client check | `tests/unit/infrastructure/repositoryClients.test.ts` | `TeamRegistryRepository` is added to its service-role list, so a wrong client fails a test. |
| Write function shape | `ingest_team_stat_snapshot` / `persist_bracket` | Same conventions: `jsonb` payload, strict key and type checks raising `22023`, `security invoker`, `search_path ''`, `service_role` only. |
| Slug rule for new programs | `link_team_programs()`'s slug expression | Moved into one SQL function, `public.program_slug(text)` (immutable), used by both `link_team_programs` and `sync_season_teams`, so a program's slug is computed in exactly one place. The script never computes slugs; it reads them back. |
| CLI plumbing (`--local`, `--write`, `--confirm-project`, project-ref check, `npx supabase status -o env` parsing, `dotenv`) | Step 1b's `scripts/stats/lib/target.ts` and its tests (git history, `746cdb6^`) | Restored into `pipeline/cli/target.ts` with `parseArgs` adapted to `--season` / `--refresh`, not rewritten. |
| Colour normalising | Step 1b's `expandHexColour` (`scripts/stats/lib/colours.ts`) | Restored into `pipeline/registry/colours.ts`, next to the new `#`-prefix and near-white rules. |
| Response validation | `zod` (already used for the field token and the request schemas) | CBBD schemas in `pipeline/sources/cbbd/schemas.ts`. |
| Test fixtures and pgTAP | `tests/factories/` style builders; `supabase/tests/database/` numbering (next is `30_...`) | Registry tests build database rows with small factories; pgTAP for the function as test 30. |

New because nothing like it exists: the outbound HTTP client (retry, budget guard, daily cache). The app's `apiGet` calls our own `/api` from the browser with no retry or key, so it doesn't fit; the CBBD client follows its error style ("Failed to <action> (<status>): <reason>").

### Layout

New top-level `pipeline/` folder (roadmap target architecture). The app never imports `pipeline/`; `pipeline/` may import `models/`, `types/database`, `infrastructure/db/readAllPages` and other plain modules, never anything that imports `server-only` or Next.

```
pipeline/
  sources/cbbd/     client.ts (fetch, retry, budget guard, cache), schemas.ts (zod), index.ts
  registry/         pure: link CBBD teams to programs, plan a season's changes, build the payload
  report/           pure: Markdown report from a plan
  cli/              syncTeams.ts (entry), target.ts (args, local / hosted; restored from step 1b)
  config/           cbbd-links.json (the link file)
infrastructure/db/TeamRegistryRepository.ts   reads + the sync_season_teams call (service role, pipeline-only)
tests/unit/pipeline/   vitest, mirrors the folders above
tests/fixtures/cbbd/   recorded, trimmed responses (teams 2026, teams 2027, conferences, info)
supabase/tests/database/   pgTAP for sync_season_teams
```

npm script: `"stats:sync-teams": "tsx pipeline/cli/syncTeams.ts"`. Entry is `.ts` (not `.mts`), as step 1b found for tsx CJS interop.

### CBBD client

- `createCbbdClient({ apiKey, cacheDir, fetch?, now?, sleep? })`; the key comes from `CBBD_API_KEY` (missing key: exit with a clear message before any call).
- Methods for what step 2 uses: `info()`, `teams(season)`, `conferences()`. Each response is parsed with a zod schema written for the fields we read (from the OpenAPI spec); unknown fields are allowed and dropped, a missing or wrongly typed field we read fails the run with the endpoint and the zod issue. Steps 3+ add methods the same way.
- **Retry:** network errors and 5xx: up to 3 attempts, backoff 1 s then 4 s. **No retry** on 429 (over the monthly limit: stop and print `resetAt` from `/info`) or other 4xx (401: print "CBBD_API_KEY rejected").
- **Budget guard:** before the first billable call of a run, call `info()` (free) and refuse when `remainingCalls - plannedCalls < 200`, printing both numbers. `plannedCalls` counts only requests not already in the cache. A `null` `remainingCalls` (unlimited tier) passes.
- **On-disk cache:** `.cache/cbbd/<UTC date>/<endpoint>-<sorted query>.json` (git-ignored). A cached request costs nothing and is reused for the rest of that UTC day; `--refresh` ignores today's cache. `info()` is never cached. Only successful, schema-valid responses are written.
- The report ends with calls used this run and calls left (from a second `info()`).

### The link file: `pipeline/config/cbbd-links.json`

Version-controlled; the owner reviews it in the PR.

```json
{
  "conferences": { "acc": 2, "americaEast": 4, "...": 0 },
  "programs": { "north-carolina-state": "NC State", "loyola-md": "Loyola Maryland", "...": "" }
}
```

- `conferences`: every one of our 32 conference keys -> CBBD conference id (by abbreviation: `americaEast` = `Am. East`, `americanAthletic` = `American`, `atlantic10` = `A-10`, `maac` = `Metro`, `missouriValley` = `MVC`, `ohioValley` = `OVC`, `southern` = `SoCon`, `wac` = `UAC`, `pac12` = `Pac-12`, the rest by name). The ids are looked up from `/conferences` when the file is written.
- `programs`: our program slug -> CBBD `school` for names that don't match exactly. The 32 pairs found in 2026 (our name -> CBBD): Maryland-Eastern Shore -> Maryland Eastern Shore; Albany -> UAlbany; Nicholls State -> Nicholls; McNeese State -> McNeese; Massachusetts Lowell River -> UMass Lowell; Tennessee-Martin -> UT Martin; San Jose State -> San José State; Saint Bonaventure -> St. Bonaventure; SIU-Edwardsville -> SIU Edwardsville; North Carolina State -> NC State; Mount Saint Mary's -> Mount St. Mary's; UMass -> Massachusetts; Sam Houston State -> Sam Houston; USC Upstate -> South Carolina Upstate; Texas Christian -> TCU; Middle Tennessee State -> Middle Tennessee; Seattle -> Seattle U; IUPUI -> IU Indianapolis; Penn -> Pennsylvania; Illinois Chicago -> UIC; Appalachian State -> App State; Louisiana Lafayette -> Louisiana; American -> American University; Loyola (MD) -> Loyola Maryland; LIU -> Long Island University; Texas A&M-CC -> Texas A&M-Corpus Christi; Southeastern Louisiana -> SE Louisiana; Texas Rio Grande -> UT Rio Grande Valley; Louisiana-Monroe -> UL Monroe; St. Thomas -> St. Thomas-Minnesota; Texas-Arlington -> UT Arlington; Queens -> Queens University. (Slugs are whatever `programs.slug` holds for those teams.)
- Matching is used only to link a program that has no `cbbd_team_id` yet. After linking, everything joins on `programs.cbbd_team_id` and `conferences.cbbd_conference_id`; names are never matched again.

### What a sync does

Reads (service role, through `readAllPages` where a table can exceed 1,000 rows): the `years` row for N, whether N has any published snapshot, all `programs`, all `conferences`, N's `teams` rows. Then `teams(N)` and `conferences()` from CBBD.

**Linking (every run):**
- Conferences: every key in the link file must exist in our table and its CBBD id in `/conferences`; a conference that has no `cbbd_conference_id` gets it. A CBBD conference used by a team of season N that maps to none of ours fails the run ("unknown CBBD conference <abbr>: add it to the link file", plus a new `conferences` row is a hand-made decision, not automatic).
- Programs: a program without `cbbd_team_id` is linked to the CBBD team whose `school` equals its link-file entry, else its `name`. A link that would give two programs the same CBBD id, or a link-file entry for a program not linked yet that names a school not in CBBD's season, fails the run. Once a program is linked, CBBD may rename its school or stop listing it. A row of season N whose program can't be linked fails the run too, open season included: its school would otherwise be added a second time.

**When a season freezes:** at its first published snapshot, not its final one. The roadmap already fixes January 1 as "the baseline for who the teams are and which conference each is in", and the first in-season snapshot is published from January 1. So a season's team list is settled by syncs before that publish (December runs, then the January 1 run, which in step 5 syncs before it ingests), and every later sync of that season, including step 5's nightly sync stage, only links ids and reports. This also keeps step 1c's cache rule simple: a published snapshot's joined `teams` columns never change, so no cache-key bump is ever needed and a game in progress never sees a team renamed under it. Cost: a correction CBBD makes after January 1 (a mascot, a colour, a late move) reaches players the next season; the report shows it.

**Frozen season (N has a published snapshot - today 2023-2026):** only the links above are written. `teams` rows are never changed. The report lists, for information, how CBBD's season differs from our rows (names, mascots, colours, conference, teams only one side has). This is how 2026 is linked in this step.

**Open season (N has no published snapshot - from 2027 on):** after linking, every CBBD team of season N becomes one `teams` row of N, built from CBBD only:

| `teams` column | Value |
|---|---|
| `program_id` | the linked program; a CBBD team that links to no program gets a **new program** (the function sets its `slug` with `public.program_slug(school)`, the rule `link_team_programs` uses; a slug clash with an existing program raises, and the dry run checks the same clash by reading existing slugs) |
| `name` | CBBD `school` |
| `mascot` | CBBD `mascot` |
| `primary_color` | `#` + CBBD `primaryColor`, lower case; if it is near-white (each channel above 230), CBBD's `secondaryColor` instead (rule: the recap dialog's background stays readable) |
| `secondary_color` | `#` + CBBD `secondaryColor` (the other one when swapped), null if CBBD has none |
| `conference_id` | our conference linked to CBBD `conferenceId` |
| `team_logo` | kept if the row exists; for a new row, the program's latest `team_logo` from an earlier year, else null (reported: "no logo") |

- Existing rows are matched by `program_id`; a column is written only when its value is distinct (`IS DISTINCT FROM`). A run with nothing new runs no `teams` statement at all (the change-tracking triggers are statement-level and fire even when no row changes). The upsert's `on conflict (program_id, year_id)` repeats the partial index's `where program_id is not null`.
- **A null from CBBD never replaces a value already in the row** (mascot, colours, logo). So a value filled by hand or by step 7's placeholders (Le Moyne's primary colour) survives later syncs before the freeze. A non-null CBBD value still replaces a different existing value: per the owner's decision, CBBD's details win, except for the colour overrides below.
- **Colour overrides (owner, 2026-12-28):** `pipeline/config/colour-overrides.json` (our program slug -> both colours) replaces CBBD's colours in an open season. It holds the schools whose CBBD colours lose the one they are known for: North Texas and Charlotte, both listed as white, keep their green. The values are the schools' own brand colours (UNT brand reference guide; UNC Charlotte's color palette page), not TeamRankings'. An unknown slug fails the run, and the report lists the overrides in use.
- `programs.name` follows CBBD `school` for programs in an open season (it is "the latest name").
- A row of N whose program CBBD no longer lists is **not deleted** (games, picks or stats may point at it); it is reported as "dropped by CBBD" and step 5's checks decide what a snapshot does with it.
- A CBBD team that would take the name of such a kept row in the same conference fails the run (names are unique per conference and season). Names handed on between CBBD's teams are fine.
- Problems that a snapshot will need fixed are reported, not failed: no logo, no primary colour (Le Moyne), no mascot.

### The database function: `sync_season_teams(payload jsonb) returns jsonb`

- `security invoker`, `set search_path = ''`, `service_role` only (revoked from `public`, `anon`, `authenticated`), like `ingest_team_stat_snapshot`. Strict like it: unknown keys, wrong types or bad ids raise `22023`.
- Payload: `{ "year": 2027, "conference_links": [{ "conference_id", "cbbd_conference_id" }], "program_links": [{ "program_id", "cbbd_team_id" }], "new_programs": [{ "name", "cbbd_team_id" }], "program_names": [{ "program_id", "name" }], "teams": [{ "program_id" | "cbbd_team_id", "name", "mascot", "primary_color", "secondary_color", "conference_id", "team_logo" }] }`. The function computes a new program's slug from its name (`program_slug`). New programs' teams refer to them by `cbbd_team_id`.
- In one transaction: set conference links and program links (only where the column is null; an existing different id raises), insert new programs, update program names, then upsert N's `teams` rows on `(program_id, year_id)` with `IS DISTINCT FROM` on every column, where a null in the payload keeps the existing value (`coalesce(excluded.x, teams.x)`), skipping the statement when the payload has no team that changes. **Raises if `teams` is non-empty and N has a published snapshot** (the frozen-season rule is enforced in the database, not only in the script).
- Returns counts: `{ conferences_linked, programs_linked, programs_created, programs_renamed, teams_inserted, teams_updated }`; the report shows them after a write.
- pgTAP first: grants (anon / authenticated get permission denied), strictness, linking, the no-overwrite rule for links, insert and update of team rows, the no-op run writes nothing (no `stats.input_changes` row queued), a null in the payload keeps the existing value, frozen-year refusal, atomicity (a bad team in the payload leaves links unwritten).

### Running it

- `npm run stats:sync-teams -- --season 2027 [--local] [--write] [--confirm-project <ref>] [--refresh]`. Dry run unless `--write`: prints the report of what would change. `--write` against hosted requires `--confirm-project` matching the project ref in `NEXT_PUBLIC_SUPABASE_URL` (as step 1b). Env from `.env` then `.env.local` via `dotenv`.
- Exit code: 0 ran (with or without changes), 1 failed (bad link, unknown conference, API error, budget guard). Problems that only a snapshot needs fixed (no logo) don't fail a sync.
- Two calls per season run (`teams`, `conferences`), zero on a same-day re-run.

### Report (Markdown, printed)

Sections, empty ones omitted: summary line (season, frozen or open, dry run or written, counts); links made; new programs; teams added; teams dropped by CBBD; moved conference (from -> to); renamed; mascot / colour changes (open season) or "differs from CBBD" (frozen season); needs attention before a snapshot (no logo, no primary colour, colour swapped for readability); CBBD conference names that differ from ours (e.g. `wac` is CBBD's "UAC"); API calls used and left.

### Hosted runs (after merge; each with the owner's confirmation)

The function only exists on hosted once the migration applies on merge, so hosted writes happen after merge:
1. `--season 2026 --write`: links 363 programs and 31 conferences (frozen year: no `teams` change, no cache-key bump). `pac12` is linked by its link-file entry on the same run, since every key is linked each run.
2. `--season 2027 --write`, once `stats.add_current_year()` has created the 2027 row on January 1: 365 team rows (with West Florida, Le Moyne and New Haven as new programs), the realignment above. 2027 has no snapshot, so nothing changes for players. Expect the report to flag Le Moyne (no primary colour) and the three new programs (no logo) for step 7.

Before merge: the dry runs against hosted (read-only) are in the PR description, and a local rehearsal (`--local --write`, twice; the second writes nothing) passes.

### Docs in this PR (no docs-only PRs)

- `docs/TEAM-STATS-PIPELINE.md`: step 2 row marked done with what was found; the CBBD season numbering verified; the decision that CBBD details replace TeamRankings ones from 2027; the "To investigate" bullet "Window of the 2026 TeamRankings numbers" replaced with: the last TeamRankings scrape ran in early March 2026, before the conference tournaments (owner, 2026-12-22); step 4 confirms the cutoff by testing a few dates (`/stats/team/season` takes `startDateRange` / `endDateRange`); the step 1c row drops "record the update time of the Firebase 2026 document"; the step 2 row's cache-key note becomes "not needed: frozen years are never changed".
- `CLAUDE.md` environment section: `CBBD_API_KEY` (pipeline only, never `NEXT_PUBLIC_`, never read by the app). `.gitignore`: `.cache/`.
- `.claude/rules/database.md`: `TeamRegistryRepository` added to the service-role list (pipeline-only); `sync_season_teams` and `program_slug` documented next to `ingest_team_stat_snapshot`; the "run `link_team_programs()` after any script inserts `teams` rows, until step 2's registry" note updated (the registry creates programs itself).

## Left to the builder

- Exact zod schemas and module boundaries inside `pipeline/`; how fixtures are trimmed (drop venue and logo fields, keep at least the 2026 and 2027 team lists whole so tests cover realignment and the 32 links).
- Report wording.
