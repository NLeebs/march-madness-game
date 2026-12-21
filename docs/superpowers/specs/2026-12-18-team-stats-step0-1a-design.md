# Team stats pipeline - steps 0 and 1a: measure Start, add the stats schema

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (approved 2026-12-18). This spec covers step 0 (measure where Start -> season spends its time) and step 1a (the Supabase schema that will hold team stats). One branch, one PR; the roadmap doc ships in the same PR (no docs-only PRs).

## Intent

- **Step 0:** before promising that moving off Firebase speeds up Start (DIAGNOSIS finding 57, 8-10 s on the real backend), find out where the time goes on a real deployment, and leave a way to measure it again after step 1c.
- **Step 1a:** give team stats a home in Supabase that steps 1b (backfill from Firebase), 1c (switch reads) and 2-7 (CBBD pipeline) all build on, without changing anything the deployed app does.

## Goals

1. `/api/season`, `/api/team-statistics/[yearId]` and `/api/bracket/simulation` report how long each phase took in a standard `Server-Timing` response header.
2. The measurement on a preview with the real backend is recorded in `docs/DIAGNOSIS.md` (finding 57) and the roadmap.
3. One additive migration: stable school identity (`programs`), per-season team details, conference keys, stats snapshots and their rows, two `service_role`-only write functions, read access for published stats only.
4. pgTAP tests written first for all of it; generated types regenerated.

## Non-goals

- Reading stats from Supabase (step 1c) or writing any stats into the hosted project (step 1b). After this PR the new stats tables are empty on the hosted project; only the seeding of `programs` and the conference keys touches hosted data (see "Data changes on deploy").
- CBBD ids beyond adding the empty columns (step 2). Snapshot pruning (step 6). `years.playable_from` (step 6).
- Any change to gameplay, the `ConferenceMap` shape or the field token.

## Anti-goals

- A migration that breaks the deployed app: it still reads Firebase and still runs `npm run migrate:teams-firebase-to-supabase`, which inserts `teams` rows without the new columns.
- A client (anon or authenticated) able to write any new table, or to read a draft snapshot.
- Timing headers that leak anything but phase names and durations.

## Facts this design rests on (checked 2026-12-18)

- Hosted `teams`: 2023-2026, 360-363 rows a year, 367 distinct names, names unique within a year, every row has a conference and a logo, each name has one logo across years. Lower-cased, dash-joined names give 367 distinct slugs.
- Four schools changed name over those years: Grambling State -> Grambling, UIC -> Illinois Chicago, Central Connecticut State -> Central Connecticut, Texas A&M-Commerce -> East Texas A&M.
- `conferences`: 32 rows with display names (`ACC`, `America East`, ...). The Firebase document and `POWER_CONFERENCE_LIST` key conferences by camelCase keys (`acc`, `americaEast`, ...); the mapping is `conferenceNameMap` in `scripts/migrations/firebaseToSupabaseTeamMigration.mjs` (32 entries, including `pac12`, which has no teams since 2025).
- Firebase values, all four years: the 11 percentages are numbers with at most 3 decimals between 0.09 and 0.83; `possessions` is a string with one decimal (61.7-78.7); `rpi` and `schedule-strength` are strings holding whole ranks 1-365 (ranked over all Division I teams, so up to the team count). Colours are `#rrggbb`, mixed case. Logos are paths like `/team-logos/swac/JacksonStLogo.png`.
- Firebase returns conferences and teams in no particular order, so key order is not part of the contract (step 1c may sort).
- The 2026 document is about 224 KB of JSON. Step 1c must cache reads per snapshot; three uncached reads a game would use the free plan's 5 GB monthly egress in about 7,000 games.
- `teams` has statement-level change-tracking triggers (`stats.input_changes`); any update queues a full rebuild of every stats job.

## Approaches considered

**Step 0**

| Option | Trade-off |
|---|---|
| **`Server-Timing` header** (chosen) | W3C standard; shows in browser devtools, Playwright and `curl -I`; costs nothing; stays in place to re-measure after 1c. Only names and durations leave the server. |
| Temporary `console.log` timings read from Vercel logs | Harder to read per request, must be removed later, Vercel log retention is short on the free plan. |
| Vercel Speed Insights / Sentry tracing | Paid or quota-bound; Sentry tracing is deliberately off. |

**Step 1a: how stats are stored**

| Option | Trade-off |
|---|---|
| **Typed columns, one row per team per snapshot** (chosen) | Check constraints catch bad values (P10) at write time; SQL can join stats to teams and conferences; about 365 small rows a snapshot. Building the `ConferenceMap` takes a join (step 1c). |
| One `jsonb` document per snapshot (Firebase in Postgres) | Trivial backfill and parity, but no value checks, no joins, and every read ships the whole 224 KB blob. |
| One row per team per stat (entity-attribute-value) | Flexible but untyped, 16x the rows, awkward to read. |

**Where per-season team details live** (mascot, colours): on the per-season `teams` row, which already holds `name` and `team_logo`, not on `programs`. A school's colours or mascot can change between seasons, and saved brackets must keep showing the season they were played with. `programs` holds identity only. *This refines roadmap call 3, which put colours on `programs`; the roadmap is updated in this PR.*

## Design

### Step 0: Server-Timing

- New `utils/api/serverTiming.ts`: a small recorder. `const timing = createServerTiming(); const stats = await timing.time("stats", () => load())`; `timing.header()` returns e.g. `stats;dur=812.4, sim;dur=95.1, total;dur=930.2` (`performance.now()`, one decimal). A phase that throws is still recorded. Names are fixed literals; no descriptions, no ids. Export from the `utils/api` barrel if it has one.
- Phases (the use cases get an optional `timing` argument, default a no-op recorder, so their callers and tests don't change). `getTeamStatisticsByYearId` does a Supabase year lookup then the Firebase read, so it records `year` and `stats` wherever it runs:
  - `GET /api/team-statistics/[yearId]`: `year`, `stats`.
  - `POST /api/season`: `checks` (origin check, in-memory burst limit, body validation), `ratelimit`, then in parallel `rules` and `year` + `stats`, then `sim` (season + Selection Sunday), `sign`.
  - `POST /api/bracket/simulation`: `checks` (origin, burst limit, body), `token` (the route's `verifyFieldToken`, before the rate limit), `ratelimit`, `session`, then inside `playTournament` `verify` (its own token check), `load` (wall time of its five parallel loads: stats, teams, rounds, round points, scoring rules) with `teams`, `rounds`, `points`, `rules` and `year` + `stats` timed individually inside it, then `sim`, `save`; `count` after a save.
  - Phases that run in parallel overlap, so their durations don't add up; `total` is the wall time of the handler. Every response, success or error, carries `total`; error responses carry the phases that ran.
- Tests first: unit tests for the recorder (order, rounding, a throwing phase, header format); integration tests assert each route sets a `Server-Timing` header naming its phases (use case mocked).
- **Measuring:** on this PR's Vercel preview (real Supabase and Firebase; previews don't save brackets), 5 cold and 5 warm runs of select year -> Start -> season screen at a laptop viewport. Record per run: each request's `Server-Timing`, its network time, and click-to-season-screen time. Taken with the Playwright browser tool if the preview is reachable, otherwise the owner reads the headers from devtools. Results (median and worst) go into DIAGNOSIS finding 57 and a "Step 0 measurement" note in the roadmap, with a line on whether Firebase is the slow part.

### Step 1a: migration `<timestamp>_team_stats_schema.sql`

**`public.programs`**: one row per school, ever.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` pk, `gen_random_uuid()` | |
| `slug` | `text not null unique` | `lower(name)` with every run of non-alphanumerics replaced by `-`, trimmed; `check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')` |
| `name` | `text not null` | Latest display name |
| `cbbd_team_id` | `integer unique` (null until step 2) | |
| `created_at` | `timestamptz not null default now()` | |

**`public.teams`** (per-season row) gains: `program_id uuid references programs(id)` (nullable in 1a: the deployed copy script inserts teams without it; `not null` comes in step 8), `mascot text`, `primary_color text`, `secondary_color text` (all nullable until 1b fills them; colours `check (... ~ '^#[0-9a-fA-F]{6}$')`). Partial unique index `(program_id, year_id) where program_id is not null`.

**`public.conferences`** gains `key text unique` (`check (key ~ '^[a-z][a-zA-Z0-9]*$')`; nullable so a future conference can be added before its key) and `cbbd_conference_id integer unique` (null until step 2).

**`public.set_conference_keys() returns integer`**: sets `key` from a built-in copy of `conferenceNameMap` (32 display name -> key pairs, matched on `conferences.conference` exactly) where `key` is null; returns rows set. Idempotent. Raises if the table has rows but any of the 32 names matches no row or more than one row, so a hosted name mismatch fails the migration (and the deploy-migrations job) instead of silently leaving keys unset. On an empty table (local and CI) it sets nothing and does not raise. The hosted names were checked on 2026-12-18 and match the map exactly, including `Pac 12`, `Ivy League` and `Summit League`. A function rather than an inline `update`, so test 29 can run it on fixture conferences. Execute revoked from `public, anon, authenticated, service_role` (one-off; it is only called by the migration). The migration calls it once.

**`public.link_team_programs() returns integer`**: creates `programs` for `teams` rows with no `program_id` and links them; returns rows linked. Idempotent. A built-in alias list maps the four renamed schools' old names to the new name's program (one program each, named after the newest name). For each unlinked team: program = alias target's program, else the program with that team's slug, else a new one. `programs.name` is set to the name in the latest year. Writes `teams.program_id` only where it is null, so a re-run updates nothing (and fires no change-tracking rebuild when nothing is unlinked: the update is skipped entirely if no row needs it). `security invoker`, `search_path ''`, execute revoked from `public, anon, authenticated`, **granted to `service_role`**: until step 2's team registry takes over, `teams` rows still arrive without a program (the deployed copy script, which is retired in 1c), and the step 1b backfill script calls it first to link any stragglers. The migration calls it once.

**`public.team_stat_snapshots`**: one row per pipeline run (or backfilled year).

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` pk | |
| `year_id` | `uuid not null references years on delete cascade` | |
| `source` | `text not null check (source in ('teamrankings', 'cbbd'))` | |
| `as_of` | `date not null` | Games counted through this date |
| `status` | `text not null default 'draft' check (status in ('draft', 'published'))` | |
| `is_final` | `boolean not null default false` | |
| `checks` | `jsonb not null default '{}'` | Run report summary (shape owned by step 5) |
| `created_at` | `timestamptz not null default now()` | |
| `published_at` | `timestamptz` | |

Constraints: `(status = 'published') = (published_at is not null)`; `not is_final or status = 'published'`; unique `(year_id) where is_final`; unique `(year_id, source, as_of) where status = 'draft'`; index `(year_id, published_at desc) where status = 'published'` for "latest published".

**`public.team_season_stats`**: one row per team per snapshot. Primary key `(snapshot_id, team_id)`; `snapshot_id` references snapshots `on delete cascade`, `team_id` references `teams on delete cascade`; index on `team_id`.

| Column | Type | Check | Firebase field |
|---|---|---|---|
| `possessions` | `numeric(4,1) not null` | 40-100 | `possessions` |
| `rpi_rank` | `smallint not null` | 1-500 | `rpi` |
| `schedule_strength_rank` | `smallint not null` | 1-500 | `schedule-strength` |
| `three_point_pct`, `two_point_pct`, `free_throw_pct`, `two_point_attempt_pct`, `offensive_rebound_pct`, `draw_foul_pct` | `numeric(4,3) not null` | `> 0 and < 1` | `stats-offensive.*` |
| `defensive_rebound_pct`, `opp_three_point_pct`, `opp_two_point_pct`, `cause_turnover_pct`, `commit_foul_pct` | `numeric(4,3) not null` | `> 0 and < 1` | `stats-defense.*` |

The 500 cap leaves room for Division I growth without letting a typo through. `numeric(4,3)` holds every Firebase value exactly; a CBBD value with more decimals is rounded to 3 by the pipeline before it is sent, so the column never silently rounds.

**`public.ingest_team_stat_snapshot(payload jsonb) returns uuid`**: creates a draft snapshot and its rows in one transaction.

```json
{
  "year": 2026,
  "source": "teamrankings",
  "as_of": "2026-03-15",
  "checks": {},
  "teams": [
    { "team_id": "<uuid>", "possessions": 69.1, "rpi_rank": 178, "schedule_strength_rank": 308,
      "three_point_pct": 0.341, "two_point_pct": 0.512, "free_throw_pct": 0.701,
      "two_point_attempt_pct": 0.623, "offensive_rebound_pct": 0.288, "draw_foul_pct": 0.201,
      "defensive_rebound_pct": 0.712, "opp_three_point_pct": 0.336, "opp_two_point_pct": 0.498,
      "cause_turnover_pct": 0.165, "commit_foul_pct": 0.198 }
  ]
}
```

Raises (`22023`, message naming the problem) when: `year` is not in `years`; `source`/`as_of` missing or invalid; `teams` missing or empty; a `team_id` appears twice; a `team_id` is not a `teams` row of that year; a stat key is missing or not a number; an unknown key is present at the top level or in a team object (stricter than `persist_bracket`, which ignores unknown keys; written fresh, e.g. by comparing `jsonb_object_keys` with the allowed list), so a typo in a pipeline field name fails loudly instead of dropping a stat. Values out of range fail on the table checks. If a draft with the same `(year, source, as_of)` exists it is deleted first, so re-running a day's ingest replaces its draft. Returns the new snapshot id. `security invoker`, `search_path ''`, execute granted to `service_role` only.

**`public.publish_team_stat_snapshot(p_snapshot_id uuid, p_final boolean default false) returns void`**: draft -> published (`published_at = now()`), and with `p_final` also `is_final`. Raises when the snapshot doesn't exist or isn't a draft; when any `teams` row of its year has no stats row in it (the app needs a complete map); when `p_final` and the year already has a final snapshot. `service_role` only.

**Privileges and RLS**

- RLS on for all three new tables. `programs`: select for everyone (`using (true)`, like `teams`). `team_stat_snapshots`: select where `status = 'published'`. `team_season_stats`: select where its snapshot is published (`exists` subquery).
- Revoke insert, update, delete (and truncate, already covered by default privileges) from `anon, authenticated` on all three; no write policies. Only the two functions write (as `service_role`, which bypasses RLS).
- The new `teams` and `conferences` columns are readable like the rest of those tables; clients still have no write grant on them (test 22).
- None of the new tables get change-tracking triggers: no stats job reads them.

### Data changes on deploy (hosted)

The migration auto-applies on merge. It adds empty tables and nullable columns, sets 32 `conferences.key` values (or fails, changing nothing, if a name doesn't match), creates 363-367 `programs` and sets `teams.program_id` on every existing row. The `teams` update queues one full rebuild of the stats jobs (change-tracking triggers), which the next 30-minute cron run does once; acceptable. Nothing the deployed app reads changes meaning: it does not read the new columns. Per the database rules, merging this PR is the explicit confirmation for these writes; the owner is told before merge.

### Tests (written first, watched fail)

New `supabase/tests/database/29_team_stats_schema.test.sql`:

- Tables, columns, types and checks exist; a percentage of 0, 1 or 45 and a rank of 0 or 501 are rejected.
- `link_team_programs` on fixture teams across two years: same name -> one program; the four renames -> one program each named after the new name; a second run links 0 rows and changes nothing (and queues no `stats.input_changes` row); slugs as specified; execute denied to anon and authenticated, allowed to service_role.
- `set_conference_keys` on fixture conferences with the 32 real names: all 32 keys match `conferenceNameMap`; a second run sets 0; with one name changed it raises; on an empty table it returns 0 without raising; execute denied to anon, authenticated, service_role.
- `ingest_team_stat_snapshot`: happy path returns a draft with all rows; each raise above; out-of-range value rejected; same `(year, source, as_of)` replaces the draft; a team from another year is rejected; anon and authenticated can't execute.
- `publish_team_stat_snapshot`: publishes; refuses an incomplete snapshot, a published one, a second final; anon and authenticated can't execute.
- RLS: anon and authenticated see published snapshots and their rows, never drafts; insert, update and delete as anon and authenticated fail.

Updated: `22_client_table_privileges.test.sql` (new tables have no client write privileges). Test 19 covers only the `stats` schema, so execute privileges on the four new `public` functions are tested in 29. `npm run db:types`; add `ProgramSupabase`, `TeamStatSnapshotSupabase`, `TeamSeasonStatsSupabase` aliases in `models/appStatsData` with lines in `tests/unit/models/databaseTypes.test.ts`. `.claude/rules/database.md` gets a short section on the new tables and functions.

## Left to the builder

- Exact SQL layout, test fixture data, constraint and index names, the error message wording.
- How the use cases receive the timing recorder (argument vs. a small context object), as long as callers that don't pass one are unaffected.
- Whether `link_team_programs` keeps its alias list as a `values` list inside the function or a small private table (a table if step 2 will add aliases; then revoke client access).

## Done when

- CI green: lint, `tsc`, vitest, db tests, `db:types:check`, e2e.
- The preview measurement is recorded in DIAGNOSIS finding 57 and the roadmap.
- The roadmap reflects this spec's refinement (identity on `programs`, per-season details on `teams`) and the egress note for step 1c.
