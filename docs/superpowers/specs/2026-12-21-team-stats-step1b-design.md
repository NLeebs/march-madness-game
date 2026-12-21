# Team stats pipeline - step 1b: backfill 2023-2026 from Firebase

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 1b). Builds on step 1a (PR #45, merged 2026-12-21: `programs`, `teams.mascot/primary_color/secondary_color`, `conferences.key`, `team_stat_snapshots`, `team_season_stats`, `ingest_team_stat_snapshot`, `publish_team_stat_snapshot`, `link_team_programs`). One branch, one PR.

## Intent

Copy the four seasons of team stats that live in Firebase into the Supabase tables from step 1a, and prove that Supabase can rebuild exactly the `ConferenceMap` the game reads today. After this step, step 1c can switch the app's reads to Supabase with nothing left to copy and a reader already proven against the real data.

The owner's priority is getting Firebase out of the app (roadmap decisions, 2026-12-18); this step is the data half of that. The app keeps reading Firebase until step 1c.

## Goals

1. Every hosted year 2023-2026 has one published, final snapshot (`source = 'teamrankings'`) holding every team of that year.
2. Mascot and colours are on the hosted `teams` rows.
3. A shared, tested function turns Supabase rows into a `ConferenceMap`; step 1c's repository will use the same function.
4. For every year, the `ConferenceMap` built from Supabase equals the Firebase document (with the colour normalization below), checked before the snapshot is published.
5. One command does it, safely re-runnable, dry-run by default.

## Non-goals

- Switching app reads, the field token, caching, `/api/years` or removing Firebase (step 1c).
- Any CBBD work (step 2+), snapshot pruning (step 6).
- Changing gameplay or what players see.

## Anti-goals

- A snapshot that differs from Firebase becoming visible to clients.
- Writing to the hosted project without the owner's explicit confirmation, or by accident (wrong env, wrong flag).
- A re-run that rewrites unchanged `teams` rows (each write to `teams` queues a full stats rebuild through change tracking) or creates duplicate snapshots.
- Stats in the repo or in a migration (about 900 KB for four years; migrations auto-apply on merge).

## Facts this design rests on (checked read-only, 2026-12-21)

- Firebase `team-statistics` has documents `2023`-`2026`; Supabase has the same four years and 1,446 `teams` rows (360/360/363/363).
- They match one to one: each Firebase team key (`doc[conferenceKey][teamKey]`) equals a Supabase `teams.name` for that year, under the conference whose `key` equals the Firebase conference key; every team's `name` field equals its key; every `logo` equals `teams.team_logo`. No team is on one side only.
- No unknown fields; every team has the ten fields of `TeamStatsSchema` (`models/teamData/TeamStats.ts`).
- `possessions` is always a string with one decimal (`"69.1"`); `rpi` and `schedule-strength` are strings of whole numbers without leading zeros (1-365). The 11 percentages are numbers with at most 3 decimals between 0 and 1.
- Colours: 44 values are 3-digit hex (`#000`, `#FFF`, `#fff`); 9 `secondary-color` values are JSON `null` (Missouri, Vanderbilt, Appalachian State, 2023-2025). Every `primary-color` is non-null. The step 1a column check allows only `#rrggbb` or null.
- The game shows only `primary-color` (`TournamentMatchup.tsx`, `TournamentRecapDialog.tsx`); `secondary-color` and `mascot` are carried but unused.
- Hosted after 1a: 32 conference keys set, 363 programs, every team linked, no snapshots.
- The service-role key and the Firebase settings are in the developer's `.env` / `.env.local`; the old copy script (`scripts/migrations/firebaseToSupabaseTeamMigration.mjs`) shows the pattern. `tsx` is a dev dependency and runs `.mts` scripts (`npm run e2e:build`).
- PostgREST returns at most 1,000 rows per request: every read of `teams` or `team_season_stats` must page.

## Approaches considered

| Option | Trade-off |
|---|---|
| **Shared reader + one script** (chosen) | The function that builds a `ConferenceMap` from Supabase rows lives in app code and is unit-tested; the script uses it for the parity check and step 1c uses it to serve the game, so parity proves the code players will run. |
| Script with its own parity code | Simpler now, but step 1c then writes a second reader that was never compared against Firebase. |
| Export Firebase to JSON and load it in a migration | Puts about 900 KB of stats in the repo, runs automatically on merge with no confirmation, and can't link to Firebase for parity. |

The owner approved the shared-reader approach on 2026-12-21.

## Design

### 1. The shared reader (app code)

New module `application/mappers/mapTeamSeasonStatsToConferenceMap.ts` (the folder has no barrel; importers use the file path like the existing mappers):

- `TEAM_SEASON_STATS_SELECT`: the PostgREST select string for `team_season_stats` with its team and the team's conference: every stat column, plus `teams(name, team_logo, mascot, primary_color, secondary_color, conferences(key))`.
- `TeamSeasonStatsRow`: the row type that select returns, derived from the generated `Database` types (no hand-written shape; a type test pins it like `tests/unit/models/databaseTypes.test.ts`).
- `mapTeamSeasonStatsToConferenceMap(rows: TeamSeasonStatsRow[]): ConferenceMap`: groups rows by `conferences.key`, keys each team by `teams.name`, and builds the ten `TeamStats` fields:

| `TeamStats` field | From |
|---|---|
| `name` | `teams.name` |
| `logo` | `teams.team_logo` |
| `mascot` | `teams.mascot` |
| `primary-color`, `secondary-color` | `teams.primary_color`, `teams.secondary_color` |
| `possessions` | `possessions` as a string with one decimal (`toFixed(1)`) |
| `rpi`, `schedule-strength` | `rpi_rank`, `schedule_strength_rank` as strings |
| `stats-offensive.*` | `three_point_pct` -> `three-point-percentage`, `two_point_pct` -> `two-point-percentage`, `free_throw_pct` -> `free-throw-percentage`, `two_point_attempt_pct` -> `two-point-attempt-percentage`, `offensive_rebound_pct` -> `offensive-rebound-percentage`, `draw_foul_pct` -> `draw-foul-percentage` |
| `stats-defense.*` | `defensive_rebound_pct` -> `defensive-rebound-percentage`, `opp_three_point_pct` -> `opp-three-point-percentage`, `opp_two_point_pct` -> `opp-two-point-percentage`, `cause_turnover_pct` -> `cause-turnover-percentage`, `commit_foul_pct` -> `commit-foul-percentage` |

- Numeric columns may arrive from PostgREST as numbers or numeric strings; the mapper converts with `Number()` before formatting.
- It throws `GameDataError` (with the team and the missing field in `details`) when a row has no team, no conference key, no logo, no mascot or no primary colour, or when two rows give the same conference key and team name. It never fills in a default.
- `TeamStatsSchema` changes `secondary-color` to `z.string().nullable()` (and the inferred type follows): today's Firebase data already has nulls, and nothing reads the field. `logo`, `mascot` and `primary-color` stay required strings.

This step does not add a repository method: the script reads with the service-role client (it must see the draft before publishing), while step 1c's repository will read published snapshots with the session client. Both pass `TEAM_SEASON_STATS_SELECT` and feed the mapper.

### 2. The backfill script

`scripts/stats/backfillFromFirebase.ts`, run as `npm run stats:backfill-firebase -- [--local] [--write] [--seed-local] [--years 2023,2024] [--confirm-project <ref>]`. Pure logic lives in small modules next to it (`scripts/stats/lib/*.ts`), each unit-tested under `tests/unit/scripts/stats/`; the entry only wires clients, flags and output.

**Clients and target.** Firebase from the `NEXT_PUBLIC_FIREBASE_*` settings in `.env`, read-only, in both modes. Supabase:
- *Hosted* (default): `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` from `.env.local`, which point at the hosted project on the developer's machine. The script refuses to run in this mode if that URL's host is `127.0.0.1` or `localhost` (a local URL must come through `--local`).
- *Local* (`--local`): `API_URL` and `SERVICE_ROLE_KEY` from `npx supabase status -o env`, ignoring the Supabase variables in `.env.local` entirely, so a local run can never pick up the hosted key. It needs the full local stack (`npx supabase start`; `npx supabase db start` runs only Postgres and reports no API URL). It refuses to run, saying to run `npx supabase start`, if either value is missing, and refuses if the URL's host is not `127.0.0.1` or `localhost`.
- The first line of output names the target (URL host) and the mode.

*Builder's call (from the review):* `.env.local` is hosted on the developer's machine, so the local target is chosen by an explicit flag that reads the local stack's own credentials, rather than by overriding environment variables.

**Safety rules.**
- Without `--write` it writes nothing anywhere (dry run).
- `--write` against a hosted target also needs `--confirm-project <ref>`, where `<ref>` equals the project ref in the URL's host; otherwise it exits before any read.
- `--seed-local` is refused without `--local`.
- Exit code 0 only when every requested year ends published and in parity (or, in a dry run, would).

**Per year, in order** (years default to every Firebase document; `--years` limits them):

1. **Load and validate.** Read the Firebase document and parse it with a strict zod schema that is `TeamStatsSchema` plus `rpi`/`schedule-strength` matching `^\d+$`, `possessions` matching `^\d+\.\d$`, colours matching `^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$` (secondary may be null). A failure stops this year with the offending team and field.
2. **Match teams.** Read the year's `teams` with `conferences(key)` (paged). Every Firebase team must match exactly one row by (conference key, name), and every row must be matched; otherwise stop this year and list both sides' leftovers. For a year without a final snapshot, build the step 5 payload now and check every value against the database's limits (possessions 40-100 with one decimal, ranks whole 1-500, percentages strictly between 0 and 1 with at most three decimals); any value the ingest would reject stops this year before anything is written, in a dry run too.
3. **Link programs.** If any matched row has no `program_id`, call `link_team_programs()` (it returns 0 and writes nothing when all are linked).
4. **Team details.** For each matched row, the wanted values are `mascot`, and both colours with 3-digit hex expanded to 6 digits (`#fFf` -> `#ffFFff`, keeping each digit's case; nulls stay null). Rows whose current values already equal the wanted ones are left alone. Changed rows are written after step 5's ingest succeeds (so a rejected ingest leaves `teams` untouched) and before step 6's parity read, with one `upsert` on `id` per batch of at most 500 rows (all of the row's not-null columns included, values otherwise unchanged), so a whole year is a few statements and a re-run writes none.
5. **Snapshot.** If the year already has a final published snapshot, skip to step 7 (parity only). Otherwise call `ingest_team_stat_snapshot` with `source: "teamrankings"`, `as_of` the year's Selection Sunday (2023-03-12, 2024-03-17, 2025-03-16, 2026-03-15; a year missing from this table stops with an error), `checks: { "backfill": "firebase" }`, and one entry per team: `team_id`, `possessions` = `Number(possessions)`, the two ranks = `Number(...)`, and the 11 percentages as they are. A leftover draft from an earlier failed run is replaced by the ingest itself.
6. **Parity on the draft.** Read the draft's rows with `TEAM_SEASON_STATS_SELECT` (paged), build the map with the shared mapper, and compare it with the Firebase document after the same colour expansion. Equality is deep and ignores key order; numbers compare exactly. Any difference stops this year (the draft stays unpublished, so clients never see it) and prints up to 20 differences as `conference / team / field: firebase vs supabase`.
7. **Publish** with `publish_team_stat_snapshot(id, true)` (final). For a year skipped at step 5, parity runs against the existing final snapshot instead and only reports.

**Dry run** does steps 1-2 against the target, computes steps 3-5 without calling anything (reports how many programs would be linked, team rows would change, and whether a snapshot would be ingested), and checks parity by feeding the would-be payload and the wanted team details through the shared mapper (the same function, with rows built in memory). It reads the target; it writes nowhere.

**Report.** One line per year: teams matched, programs linked, team rows updated, snapshot (ingested + published / already final / would ingest), parity (equal / N differences), and a closing line with the total. Nothing else is printed per team unless there is a problem.

### 3. Local rehearsal (`--seed-local`)

The local database has no years, conferences or teams. With `--seed-local` (only with `--local`) the script first creates, if missing: the four `years` rows, one `tournament_scoring_rules` row per year (like `stats.add_current_year()`), the 32 conferences (display names and keys from the 1a key map, `is_power_conference` from `POWER_CONFERENCE_LIST`), and one `teams` row per Firebase team (name, conference, logo). Then the normal steps run. The rehearsal is: `npx supabase start` (full stack), `npx supabase db reset`, `npm run stats:backfill-firebase -- --local --seed-local --write`, then `npm run stats:backfill-firebase -- --local --write` (must report no team rows updated and "already final" for every year, proving the re-run is a no-op).

### 4. Hosted run (after merge, with the owner's confirmation)

Order, each step reported to the owner:

1. `npm run stats:backfill-firebase` against hosted: dry run, must show 1,446 matched, 0 programs to link, the expected team rows to update, 4 snapshots to ingest and parity equal for every year.
2. The owner confirms in the conversation. Then `npm run stats:backfill-firebase -- --write --confirm-project <ref>`.
3. Read-only check through the Supabase MCP: 4 final published snapshots, 1,446 stats rows, `teams` with mascot and primary colour set on every row.

Effect on hosted data: about 1,446 `teams` updates in a few statements (mascot and colours; queues one full stats rebuild, done by the next 30-minute cron run), 4 snapshots and 1,446 stats rows (well under 1 MB of the 500 MB free-plan database). The deployed app does not read any of it yet.

### 5. Tests (written first, watched fail)

- `tests/unit/mappers/mapTeamSeasonStatsToConferenceMap.test.ts`: maps a two-conference fixture to the expected `ConferenceMap` (every field, `possessions` `69` -> `"69.0"`, ranks to strings, numeric strings accepted); null secondary colour stays null; each `GameDataError` case; a duplicate (conference, name) throws.
- Type test: `TeamSeasonStatsRow` is what `TEAM_SEASON_STATS_SELECT` returns from the generated types.
- `tests/unit/scripts/stats/*.test.ts` for the pure modules: the strict Firebase schema (each rejection above); team matching (exact, missing on either side, duplicate); colour expansion (case kept, null kept, 6-digit untouched); the team-details diff (unchanged rows skipped); payload building (string -> number, all 14 stats, `as_of` by year, unknown year rejected); the parity comparer (equal regardless of key order, reports field-level differences, caps at 20); target and flag rules (hosted `--write` without a matching `--confirm-project` refused; `--seed-local` without `--local` refused; a local URL without `--local` refused; `--local` with a non-local URL or missing status values refused).
- The existing `TeamStatsSchema` users still type-check with the nullable secondary colour.
- No DB test changes: the SQL is unchanged. The rehearsal (section 3) is the end-to-end check and its output goes in the PR description.

### 6. Docs

- `.claude/rules/database.md`: a line on the backfill command, its safety flags, and that hosted `--write` needs the owner's confirmation.
- Roadmap: mark 1b done when the hosted run is verified, with the date and counts.

## Left to the builder

- Module names inside `scripts/stats/lib/`, how the entry parses flags, output wording.
- How the dry run builds in-memory rows for the mapper, as long as it uses the shared mapper.
- Whether the strict Firebase schema extends `TeamStatsSchema` or is written beside it.

## Done when

- CI green (lint, `tsc`, vitest, db tests, `db:types:check`, e2e).
- The local rehearsal passes twice in a row (second run a no-op), output in the PR.
- After merge and the owner's confirmation: the hosted run reports parity equal for all four years, and the read-only check matches.
