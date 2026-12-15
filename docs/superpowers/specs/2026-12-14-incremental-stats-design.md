# Incremental stats (findings 27, 28, 29, 30) - design

Date: 2026-12-14. Status: draft for approval.

## Revision after review (2026-12-15)

The PR #36 review found that the counter rows in `stats.input_versions` made writers wait for each other. This section replaces every mention of `input_versions`, `user_full`, `global` and recorded versions below.

Problems, all reproduced locally:

- Any open transaction that had touched a tracked table made every bracket save hang until its timeout.
- Saves deadlocked with team edits (row locks and foreign-key checks taken in the opposite order to the counter lock), and mixed transactions deadlocked on the two counter rows.
- `anon` and `authenticated` still had write grants on `teams` and `rounds`. Statement-level triggers fire even when RLS filters out every row, so anyone could force full rebuilds.

Changes:

- `stats.input_changes(id, job)` replaces the counters. Triggers append one row per affected job: `user_bracket_stats` and `user_total_stats` where the table below says `user_full`; `global_team_stats`, `global_conference_stats` and `seed_matchup_stats` where it says `global`.
- `stats.claim_input_changes(job)` replaces the version comparison. It deletes the job's rows before any input is read and returns true when it deleted any or the job has no `refresh_log` row. A row that isn't committed yet is invisible to the delete and stays for the next run; a failed run rolls the delete back. This doesn't depend on commit order, which is why neither a sequence nor "highest id seen" is used.
- The migration seeds one row per job, so each job's first run after deploy is a full rebuild. `refresh_log.fingerprint` is dropped.
- Insert, update and delete on `teams` and `rounds` are revoked from the client roles.
- Considered and rejected: taking the counter locks in a fixed order. It fixes the deadlocks but saves would still hang behind an open transaction.

Tests: 28 (second session through dblink: no waiting, no lost change), 22 (client grants), 12 (claim).

## Why

The app must stay on the Supabase free plan. The stats jobs read the whole history of brackets, picks and games, so their cost grows with every bracket ever saved:

- **27:** when anything changes, `stats.refresh_user_bracket_stats` and `stats.refresh_user_total_stats` rebuild every non-anonymous bracket.
- **28:** every 30 minutes `stats.inputs_fingerprint()` scans brackets, picks joined to games, and teams to decide whether anything changed. On a quiet site this scan is the job's entire cost (48 runs a day; the last real rebuild was 2026-11-25).
- **29:** the global jobs (`refresh_global_team_stats` every 12 h, `refresh_global_conference_stats` and `refresh_seed_matchup_stats` daily) always re-read everything.
- **30:** `rounds` is not part of any change check.

Hosted data today (2026-12-14): 59 brackets (48 from signed-in users, 3 users), about 3,700 picks, about 4,000 games, a 45 MB database. Cost is low now; this work keeps it flat as data grows.

## Goals

- When nothing changed, every stats job does a constant-size read (a few rows of a tiny table) and returns.
- When new brackets were saved, the per-user jobs read only those brackets plus the affected users' brackets for the affected years, plus one pass over `user_total_stats` for each affected year to re-rank it.
- Stats tables end up exactly as a full rebuild would leave them. A full rebuild stays available and is used whenever the incremental path can't be trusted.
- Also fixes finding 30: `rounds` changes are tracked.

## Non-goals

- No incremental global stats. The global jobs only gain a skip check; when inputs changed they still rebuild in full (they run at most twice a day).
- No change to cron schedules, stats table shapes, dashboard RPCs, or app code. `types/database.ts` should not change (only the private `stats` schema and triggers change); regenerate it anyway to confirm.
- No change to how stats are calculated: every value matches what today's functions produce.

## Anti-goals

- Stats that silently go stale: a bracket that is saved but never counted, or a deleted bracket still counted. Any doubt falls back to a full rebuild.
- Slowing down or breaking `persist_bracket`. Triggers add a few small writes per save, and a trigger failure must not be possible from ordinary inputs.
- Opening the `stats` schema to client or service roles.

## Constraints

- The migration auto-applies to production on merge and must work with the deployed app (it does: the app never calls `stats.*`, and `persist_bracket` is unchanged).
- `persist_bracket` runs as `service_role`, which has no access to the `stats` schema, so trigger functions are `security definer` (owner postgres) with `set search_path = ''`, and each has its own `revoke execute ... from public, anon, authenticated, service_role` (test 19).
- pgTAP tests first (TDD): write the failing tests, then the migration.
- After a bracket is saved, its picks and games never change through the app (client writes revoked, step 9). Saves are atomic: the bracket, its 67 games and 63 picks commit together.

## Approaches considered

- **A. Skip checks only (28 + 29):** a change counter replaces the fingerprint scan; any change still triggers a full rebuild. Smallest change, removes today's cost, but rebuilds still grow with history.
- **B. Skip checks plus incremental per-user refresh (27 + 28 + 29 + 30).** **Picked by the user.** The same change tracking also records which brackets are new, so the per-user jobs compute only those.
- Change tracking inside `persist_bracket` instead of triggers: rejected (my call). It misses account deletions (cascade deletes), manual SQL fixes, and test helpers that insert rows directly. Triggers catch every write.
- Using a sequence (`nextval`) as the counter: rejected (my call). A sequence value is visible before its transaction commits, so a job could record a version whose rows it never saw and skip them forever. A counter row updated inside the writing transaction is only visible once the writes are.

## Design

### Change tracking (new, private `stats` schema)

- `stats.input_versions(source text primary key, version bigint not null)`, seeded with two rows:
  - `user_full`: bumped when something happened that the incremental per-user path can't handle.
  - `global`: bumped on any change to any input of the global jobs.
- `stats.pending_brackets(bracket_id uuid primary key)`: brackets whose per-user stats need computing.
- Statement-level `after` triggers (with transition tables for inserts), trigger functions `security definer`:

| Table | Insert | Update | Delete / truncate |
|---|---|---|---|
| `user_brackets` | queue new ids where `user_id is not null`; bump `global` | bump `user_full`, `global` | bump `user_full`, `global` |
| `user_picks` | queue distinct `bracket_id`s; bump `global` | bump `user_full`, `global` | bump `user_full`, `global` |
| `tournament_games` | queue distinct non-null `bracket_id`s; bump `global` | bump `user_full`, `global` | bump `user_full`, `global` |
| `teams` | bump `user_full`, `global` | same | same |
| `rounds` | bump `user_full`, `global` | same | same |
| `tournament_round_scoring` | bump `global` | same | same |

  Queuing a bracket from picks/games inserts too means rows added to an existing bracket (by tests or a manual fix) get recomputed. The queue holds only brackets that need work: the picks and games triggers join their transition table to `user_brackets` and queue only ids with `user_id is not null` (at most 67 rows per save), so an anonymous save queues nothing (my call). The refresh still skips ids that are anonymous or gone. Queue inserts use `on conflict do nothing`. One trigger per event (transition tables need single-event triggers). A `global` bump is one row update per statement, so a save touches the counter three times in one transaction (my call; contention is negligible at the 500 saves/day cap).

  `user_bracket_stats` deletes cascade from `user_brackets` on their own; the `user_full` bump on delete is what fixes `user_total_stats`.

### Recording what a job has seen

Keep `stats.refresh_log(job, fingerprint jsonb, refreshed_at)`. `fingerprint` now holds `{"version": n}`: the counter value the job last processed (`user_full` for the per-user jobs, `global` for each global job). A missing row means "never ran": full rebuild. This keeps the documented escape hatch: `delete from stats.refresh_log;` forces every job to rebuild on its next run. Existing rows hold old-style fingerprints that never match, so the first run after deploy is a full rebuild for every job, which also covers brackets saved before the triggers existed.

`stats.inputs_fingerprint()` is dropped. `stats.inputs_changed` and `stats.record_refresh` are kept (they compare and store jsonb) or replaced by version-based helpers, builder's call.

### Order of operations (correctness)

Each job reads the counter value **first**, then reads inputs, then records that value. Under read committed, anything committed after the counter read is either included in the computation (harmless) or bumps the counter again (next run sees it). A job never records a version newer than what it read, so no change is lost.

For the per-user queue, the job claims work with one `delete from stats.pending_brackets returning bracket_id`. Rows committed after that statement stay queued for the next run. If the job fails, its transaction rolls back and the queue is intact.

### Per-user refresh: `stats.refresh_user_stats()` (the cron entry point, unchanged name)

0. Take a transaction-level advisory lock so a manual run can't overlap the cron run (my call); every job does the same with its own lock key. `refresh_user_stats()` returns boolean (true = something was written).
1. Read `user_full`. If it differs from what both per-user jobs recorded (or a log row is missing): full path. Clear the queue right after reading the version and before rebuilding (the full rebuild covers those brackets; a save that commits mid-rebuild stays queued), rebuild both tables in full exactly as today, record the version for both jobs.
2. Otherwise claim the queue. If empty, return (constant-size read).
3. Incremental path for the claimed brackets that are non-anonymous and still exist:
   - Upsert `user_bracket_stats` for those brackets only (same query as today, filtered to the claimed ids; same `is distinct from` guard).
   - Recompute `user_total_stats` for the `(user_id, year_id)` pairs those brackets belong to, reading all of those users' brackets in those years (averages, last three/ten, top champion and conference need the full set for the pair). Same upsert and guard.
   - Re-rank each affected year: recompute `high_score_rank`, `average_score_rank` and `champions_guessed_correctly_rank` over that year's `user_total_stats` rows and update only rows whose ranks changed. Ranks are computed exactly as today (same `rank()` windows and null handling).
4. Record the version for both jobs (unchanged in the incremental path, so the record is a no-op; `refreshed_at` updates).

`stats.refresh_user_bracket_stats(p_fp)` and `stats.refresh_user_total_stats(p_fp)` are refactored so the full and incremental paths share one query each. Suggested shape (builder's call): `stats.compute_user_bracket_stats(p_bracket_ids uuid[])` and `stats.compute_user_total_stats(p_user_ids uuid[], p_year_ids uuid[])` where null means all, plus `stats.rank_user_total_stats(p_year_ids uuid[])`. The full path also keeps today's delete sweeps. Whether the two old function names survive is the builder's call; the cron job only calls `stats.refresh_user_stats()`. Any surviving or new function gets its revoke.

### Global jobs

`refresh_global_team_stats`, `refresh_global_conference_stats` and `refresh_seed_matchup_stats` each read `global` first, return if it equals their recorded version, otherwise rebuild as today and record it. They change from `returns void` to `returns boolean` (true = rebuilt), like the per-user ones; the cron commands (`select stats.refresh_...()`) need no change. If changing the return type requires `drop function`, recreate the revoke.

## Tests (pgTAP, written first)

New file(s) after `25_`, plus updates to 12, 13, 14, 15-17, 19, 20 where they reference `inputs_fingerprint` or assume an always-rebuild. Cover:

- Triggers: a `persist_bracket` call queues exactly that bracket and bumps `global` but not `user_full`; an anonymous save queues nothing; update/delete on brackets, picks, games and any change to teams/rounds bump `user_full`; `tournament_round_scoring` bumps only `global`.
- Trigger functions run when the writer is `service_role` (no stats-schema access) and are not executable by client roles or service role directly (test 19).
- Skip: with nothing queued and versions recorded, the per-user and global jobs write nothing (row `updated_at`s unchanged, refresh returns false).
- Incremental equals full: save several brackets for two users across two years, run the job (incremental), snapshot both stats tables; then `delete from stats.refresh_log`, run again (full), and assert the tables are identical, ranks included.
- Re-rank: a new bracket that lifts one user's high score changes the other users' ranks in that year and leaves other years untouched.
- Fallbacks: deleting a bracket (or its user) removes it from the totals on the next run; changing a team's conference updates `top_picked_conference_id`.
- Queue safety: a failing refresh leaves the queue intact (simulate by raising inside a savepoint, or call the claim inside a rolled-back block).
- `delete from stats.refresh_log` forces a full rebuild.

DB tests must still pass on a non-empty database (they compare before/after and count only fixture rows).

## Docs to update in the same PR

`docs/DIAGNOSIS.md` (27-30 fixed; roadmap "Later" row), `.claude/rules/database.md` (stats schema section: change tracking, triggers need security definer and revokes, escape hatch), `supabase/cron/jobs.md` (what each job now checks).

## Left to the builder

Function names and how the shared queries are factored; whether `inputs_changed` / `record_refresh` are reused; trigger names; migration split (one migration is fine).
