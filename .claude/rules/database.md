---
paths:
  - "supabase/**"
  - "infrastructure/db/**"
  - "models/**"
  - "types/database.ts"
  - "scripts/db/**"
---
# Database (Supabase / Postgres)

## Schema and migrations

- Baseline schema (tables, RPC functions, RLS policies, grants) is in `supabase/migrations/20261103195820_remote_schema.sql`, dumped from the hosted project - keep it an exact mirror; put changes in new migrations.
- Tables: `years`, `teams`, `conferences`, `rounds`, `tournament_scoring_rules`, `tournament_round_scoring`, `user_brackets`, `tournament_games`, `user_picks`, `user_bracket_stats`, `user_total_stats`, `global_team_stats`, `global_conference_stats`, `seed_matchup_stats`, `profiles`, `rate_limits`, `programs`, `team_stat_snapshots`, `team_season_stats`.
- Most dashboard stats come from Postgres RPC functions (`get_top_performing_teams_by_year`, `get_top_picked_teams_by_year`, etc.) called via `supabase.rpc(...)`.
- Repositories read with the cookie-scoped session client (`supabaseServer.ts`, anon key; acts as `anon` when logged out), so RLS applies to every app read (step 13). `getYears`, `getRounds` and `TeamStatsRepository` use the cookie-less anon client (`supabaseAnon.ts`, RLS as `anon`) so `/api/years`, `/api/rounds` and the team stats (per snapshot, `loadSnapshotStats`) can be cached; `unstable_cache` forbids `cookies()`. Service role (bypasses RLS) is used only by `BracketPersistenceRepository` (`persist_bracket`), `RateLimitRepository` (`check_rate_limits`) and `TeamRegistryRepository` (`sync_season_teams`; pipeline-only, never imported by `app/`). `tests/unit/infrastructure/repositoryClients.test.ts` pins which client each repository builds and calls every read repository method to check none reaches for service role. A new read must work for the role that calls it: `24_rls_app_reads.test.sql` checks every dashboard RPC gives `authenticated` the same rows as service role, and that a signed-in user reads their own brackets, picks, stats and profile but never another user's brackets, picks or stats (profiles are public). It also runs `select *` on every table the app reads with `select("*")`, so a column-level revoke fails the test.
- `tournament_round_scoring` is readable by anon and authenticated (policy `tournament_round_scoring_select_public`, migration `20261130120000`) and writable by no client. `getRoundPoints` reads it with the session client; test 01 checks anon and authenticated can run its join to `rounds`.
- Migrations auto-apply to production on merge to `main` via `.github/workflows/deploy-migrations.yml`, so each one must work with the currently deployed app code.
- Clients have `select` only on `user_brackets` and `user_picks`: authenticated sees only its own brackets (`user_brackets_select_authenticated`), `user_picks_select_own` (no role clause) allows picks whose bracket belongs to `auth.uid()`, and anon can read neither (no matching rows); insert/update/delete/truncate and column grants are revoked and the write policies dropped (migration `20261119202903`). All writes go through the server (service role). The column-grant header comment in `20261109143058` is superseded, so a new column needs no client grant.
- Client roles (anon, authenticated) have no TRUNCATE on any public table, including tables created later (default privileges), and can read every `tournament_games` column except `bracket_id` via column grants (migration `20261119230000`, test 22). A new `tournament_games` column is not client-readable unless added to that grant.
- `public.persist_bracket(payload jsonb) returns uuid` (migration `20261119202448`) saves a bracket, its games and picks in one transaction; `service_role` only. The payload shape is in the migration. `tournament_games.bracket_id` (nullable FK to `user_brackets`, on delete cascade, indexed) ties each game to its bracket. `public.backfill_tournament_game_brackets()` (no client or service_role execute) fills it for legacy rows: picked games from their pick, unpicked games (play-ins) from the one bracket of the same year saved within 5s; a game near zero or several brackets stays null. It is idempotent.
- Migration `20261119230100` re-runs `backfill_tournament_game_brackets()` for brackets the old app saved between the 9a-1 merge and the 9a-2 deploy. If a bracket still slips through, re-run `select public.backfill_tournament_game_brackets();` by hand as the migration role (postgres); it is idempotent, and only with explicit confirmation on the hosted project.
- `public.rate_limits(key, window_start, count)` (migration `20261202120000`, step 14) holds fixed-window request counters: RLS on, no policies, no client privileges. `public.check_rate_limits(p_keys text[], p_window_seconds integer[], p_limits integer[], p_increments boolean[] default null)` (security invoker, `service_role` only) goes through the windows in array order and returns one row: the first key over its limit with `retry_after_seconds` (>= 1), later windows untouched, or `(null, null)` when all pass; it raises on empty or mismatched arrays. A counted window (`p_increments[i]` true, or `p_increments` null) is upserted and incremented and denied when the new count exceeds the limit; an uncounted one (false) is only read and denied once it already holds the limit. The app checks the site-wide `tournament:global:day` cap uncounted and counts it only after a bracket is saved. The `Prune Rate Limits` cron job (`17 * * * *`) deletes rows older than 2 days. Test 25.

## Team stats (migration `20261221141749`, pipeline step 1a)

Roadmap `docs/TEAM-STATS-PIPELINE.md`. The app reads team stats only from these tables (step 1c): the year's latest published snapshot, or the one the field token names. A local database has no team stats until the pipeline can load a season (steps 2-5), so no year is playable locally: develop against the hosted project. Test 29 covers all of it except the step 2 functions (test 30).

- `programs` (one row per school, ever: `slug`, latest `name`, `cbbd_team_id`) holds identity only. Per-season details (`name`, `team_logo`, `mascot`, `primary_color`, `secondary_color`) stay on `teams`, which links by `program_id` (nullable until step 8; one team per program a year). `conferences.key` is the camelCase key the `ConferenceMap` uses; `cbbd_team_id` / `cbbd_conference_id` are filled in step 2.
- `team_stat_snapshots` (draft -> published, at most one `is_final` per year) and `team_season_stats` (one row per team per snapshot, typed columns with range checks). Clients read published snapshots and their rows only; no client writes any of the three tables (test 22). None has change-tracking triggers.
- Snapshot writes go through two `service_role`-only functions: `ingest_team_stat_snapshot(payload jsonb) returns uuid` (strict: unknown keys, non-number or over-precise stats, teams of another year raise 22023; replaces a draft with the same `(year, source, as_of)`, never a published one) and `publish_team_stat_snapshot(p_snapshot_id, p_final default false)` (refuses a snapshot missing any team of its year).
- `sync_season_teams(payload jsonb) returns jsonb` (migration `20261228135819`, step 2, `service_role` only, test 30) applies one season's registry changes in one transaction and returns the counts of rows changed. Payload: `year`, `conference_links`, `program_links`, `new_programs`, `program_names`, `teams` (all required, lists may be empty; entry shapes are in the migration). Strict: unknown keys, wrong types and unknown ids raise 22023; a malformed colour raises 23514; a slug or CBBD id that is already taken raises 23505, including a program or conference link to an id another row holds (a new program already stored with the same slug and CBBD id is skipped); an unknown year raises P0002.
  - Frozen year: once a year has any published snapshot, only the two link lists may be non-empty (22023 otherwise). A run with anything else locks the year's snapshot rows first, so it waits for a publish in progress. Still, never overlap a sync and a publish of the same season: a draft both ingested and published during the sync slips through.
  - Unlinked teams: a non-empty `teams` list raises 22023 while the year has `teams` rows with no `program_id`; run `link_team_programs()` first.
  - A CBBD id is set once: a different existing one raises. A null never replaces a stored mascot, colour or logo, and teams missing from the payload are kept.
  - Team names are unique per conference and year. Teams in one payload may hand names on to each other; a name another row keeps raises 23505, and the planner refuses it before any write.
  - A re-run of the same payload is a no-op, and with no team to change it runs no `teams` statement, so it queues no stats rebuild.
- `program_slug(name text)` (immutable, `service_role` only) is the only place a program's slug is computed; `sync_season_teams` and `link_team_programs` both use it. Accented letters drop out (`San José State` -> `san-jos-state`).
- `link_team_programs()` (`service_role`) creates and links programs for teams with no `program_id`; it matches a program by its current `name` first, then by slug (the sync renames programs but keeps their slugs), and knows the four schools renamed in 2025. The team registry (`sync_season_teams`) creates and links programs itself; this one is kept for `teams` rows inserted by hand. It skips the `teams` update when nothing is unlinked, so a re-run queues no stats rebuild.
- `loadSnapshotStats` caches a snapshot's stats rows, plus the joined `teams`/`conferences` columns and the mapper output, under `["team-stats-snapshot", "v1", id]`: bump `v1` whenever the mapper changes or joined team/conference columns change for a year that already has a published snapshot.
- `set_conference_keys()` (no client or service_role execute) was run once by the migration; it raises if a mapped conference name is missing.
- Backfill (step 1b, PR #46): 2023-2026 were copied from Firebase as one final published snapshot each, proven equal to Firebase; the script (`scripts/stats/`) was deleted in step 1c with Firebase and is in git history.

## Generated types

- `types/database.ts` is generated from the local database by `npm run db:types` (`scripts/db/generate-types.mjs`, which runs `npx supabase gen types typescript --local --schema public`). Never edit it by hand. It is committed with LF endings (`.gitattributes`).
- After adding or changing a migration: `npx supabase db start` (or `npx supabase db reset` if the DB is already running), then `npm run db:types`, and commit `types/database.ts` in the same PR. CI's `db-tests` job runs `npm run db:types:check` and fails if the committed file is stale. `tests/unit/models/databaseTypes.test.ts` asserts the models match the generated types. The repo-wide strict `npx tsc --noEmit` (CI) catches `| null` differences there. If you add a model, add it to that test.
- A failed generation (DB not running) exits non-zero and leaves the committed file untouched.
- The three Supabase clients (`supabaseClient.ts`, `supabaseServer.ts`, `supabaseServiceRole.ts`) and every repository are typed with `Database`, so a misspelled table, column, RPC name or RPC argument fails `tsc`.
- `models/appStatsData` types are aliases of the generated types, not hand-written shapes:
  - Row types keep the existing names: `XSupabase = Tables<"table">`.
  - Inserts use `XInsertSupabase = TablesInsert<"table">`.
  - RPC result models are built from `RpcRow<"function_name">` (`models/appStatsData/rpc.ts`).
- A new table or RPC the app reads gets an alias in `models/appStatsData` and a line in `tests/unit/models/databaseTypes.test.ts` (type-level; `tsc` checks it, not vitest).
- Repository casts (`as XSupabase`) are only for cases the typed client can't express; each needs a `// cast: <reason>` comment.

## CI token

The CI secret `SUPABASE_ACCESS_TOKEN` is a scoped personal access token for this project only. It needs connection-pooling config read (`database_pooling_config_read`) and storage config read on top of the database permissions; without pooling read, `supabase link` silently skips the pooler URL and `db push` then fails with a misleading IPv6 error. The token expires within a year, and its replacement needs the same permissions.

## Database tests

DB tests live in `supabase/tests/database/`: run `npx supabase db start` first, then `npx supabase test db` (local only). Files 01-11 depend on the helpers that `00_helpers.test.sql` commits, so run the whole suite rather than a single file on a fresh DB.

## Stats schema

Stats computation runs as SQL functions in the private `stats` schema (not exposed to the Data API; no EXECUTE for anon/authenticated/service_role), scheduled by pg_cron jobs created in migration `20261109211628_schedule_stats_jobs_in_sql.sql` (documented in `supabase/cron/jobs.md`).

- Every new `stats.*` function needs its own `revoke execute ... from public, anon, authenticated, service_role` (a per-schema default can't do it; test 19 enforces it).
- Stats upserts use an `IS DISTINCT FROM` guard so unchanged rows aren't rewritten.
- Change tracking (migration `20261214120000`): statement-level triggers on `user_brackets`, `user_picks`, `tournament_games`, `teams`, `rounds` and `tournament_round_scoring` append to `stats.input_changes(id, job)`, one row per job whose inputs changed, and queue new brackets in `stats.pending_brackets`. A job first deletes its own rows with `stats.claim_input_changes(job)`, before reading any input; true means rebuild. The trigger functions are `security definer` with `search_path ''` and execute revoked, because the writers (service role, the `persist_bracket` RPC) have no rights on `stats`.
- Writers only insert into `stats.input_changes`, so an open transaction on a tracked table doesn't block bracket saves through change tracking. Never replace it with a shared counter row (saves hung and deadlocked, PR #36 review), and never skip the insert because a row already exists (a running job may have claimed it). Ordinary row locks still apply: an open transaction that changed a team's `name` or `conference_id` blocks saves that use that team. Test 28 covers this with a second session (dblink).
- Clients must have no insert, update or delete grant on a tracked table: statement-level triggers fire even when RLS filters out every row, so a grant lets anyone force full rebuilds (test 22).
- `stats.refresh_user_stats()` (returns boolean) is incremental: it computes only queued brackets, their `(user, year)` totals, and re-ranks those years. It does a full rebuild when either per-user job has a change row (update, delete or truncate of brackets, picks or games, or any change to teams or rounds) or either per-user job's `stats.refresh_log` row is missing. The three global jobs return boolean and skip when they have no change row. `stats.refresh_log` holds only when each job last did work.
- `delete from stats.refresh_log;` forces every job to rebuild on its next run (use it after editing a round name or fixing stats logic). Hosted project: only with explicit confirmation.
- The project has no Edge Functions. The old stats Edge Functions were deleted on 2026-11-19 (step 5b); their source is in git history.

## Hosted project

- Never run writes, migrations, or destructive SQL against the hosted project without explicit confirmation. Claude's Supabase MCP server (`.mcp.json`) is read-only.
- To refresh the schema snapshot use `npx supabase db dump --remote=<ref> -p "$SUPABASE_DB_PASSWORD"` (read-only; password lives in `.env.local`) - not `db pull --remote`, which in CLI v3 also writes to the hosted migration history.
