# Incremental Stats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Superseded in part (2026-12-15):** the `stats.input_versions` counters were replaced by the append-only `stats.input_changes` log after the PR #36 review. See "Revision after review" in the spec.

**Goal:** Stats cron jobs do a constant-size read when nothing changed, per-user stats are computed only for newly saved brackets, and the global jobs skip when their inputs are unchanged (findings 27, 28, 29, 30).

**Architecture:** Statement-level triggers on the input tables queue new signed-in brackets in `stats.pending_brackets` and bump counters in `stats.input_versions` (`user_full`, `global`). `stats.refresh_user_stats()` runs a full rebuild when `user_full` moved (or a log row is missing), otherwise computes only the queued brackets, their `(user, year)` totals, and re-ranks those years. Global jobs compare `global` with their recorded version.

**Tech Stack:** Postgres (Supabase local via Docker), plpgsql, pgTAP (`npx supabase test db`), pg_cron.

**Spec:** `docs/superpowers/specs/2026-12-14-incremental-stats-design.md`

## Global Constraints

- Branch `feat/incremental-stats`; PR into `main`. Never commit to `main`.
- Every new `stats.*` function (trigger functions included) gets its own `revoke execute on function ... from public, anon, authenticated, service_role;` (test 19 enforces it).
- Trigger functions: `security definer`, owner postgres (default for migrations), `set search_path = ''`, fully qualified names.
- Every stats upsert keeps an `is distinct from` guard so unchanged rows are not rewritten.
- Stat values must equal what today's functions produce. Copy the existing query bodies from `20261109210015_refresh_user_bracket_stats.sql`, `20261109210319_refresh_user_total_stats.sql` and the three global migrations; only add filters/parameters.
- `stats.refresh_log.fingerprint` stores `{"version": <bigint>}`. A missing row means "never ran" (full rebuild). `delete from stats.refresh_log;` forces every job to rebuild.
- Each job reads its counter value **before** reading inputs, and records that value (never a later one).
- Cron schedules and commands stay byte-identical (test 19's `results_eq`).
- Migrations must work with the deployed app (they do: the app never calls `stats.*`; `persist_bracket` is unchanged).
- DB tests run inside `begin; ... rollback;`, must pass on a non-empty local DB, and count only fixture rows.
- Run DB tests: `npx supabase db reset` (applies migrations) then `npx supabase test db`. Run the whole suite, not a single file (files depend on `00_helpers`).

## Review Focus

1. **A bracket saved while the refresh is running** must be computed on a later run, not dropped. Task 2 claims the queue with one `delete ... returning`; Task 2 Step 1 includes `queue rows inserted after the claim survive`.
2. **A failed refresh** must leave the queue and recorded versions untouched (the transaction rolls back). Task 2 Step 1 includes `a refresh that errors keeps the queue`.
3. **Rank columns overwritten with null** by the incremental totals upsert (it doesn't compute ranks). Task 2's upsert must neither set nor compare rank columns; pinned by the incremental-equals-full test, which compares ranks.
4. **Deleting a user account** (cascade through `auth.users`) must remove that user from totals and re-rank the others. Task 2 Step 1 includes `deleting a user re-ranks the year on the next run`.
5. **service_role saving a bracket** must not fail on the `stats` schema it can't access. Task 1 Step 1 includes `persist_bracket as service_role queues the bracket`.

---

### Task 1: Change tracking (counters, queue, triggers)

**Files:**
- Create: `supabase/migrations/20261214120000_stats_change_tracking.sql`
- Create: `supabase/tests/database/26_stats_change_tracking.test.sql`
- Modify: `supabase/tests/database/19_stats_cron_and_privileges.test.sql` (privilege checks on the two new tables)

**Interfaces:**
- Produces:
  - `stats.input_versions(source text primary key, version bigint not null default 0)`, seeded `('user_full', 0)`, `('global', 0)`.
  - `stats.pending_brackets(bracket_id uuid primary key)` (no FK: a queued bracket may be deleted before the refresh; the refresh skips missing ids).
  - `stats.bump_versions(p_sources text[]) returns void`: `update stats.input_versions set version = version + 1 where source = any(p_sources)`.
  - Trigger functions (all `returns trigger`, `security definer`):
    - `stats.on_bracket_insert()`: queues `new_rows.id where user_id is not null`, bumps `{global}`.
    - `stats.on_child_insert()`: used by `user_picks` and `tournament_games` insert triggers; queues distinct `new_rows.bracket_id` joined to `public.user_brackets` with `user_id is not null`; bumps `{global}`.
    - `stats.on_user_input_change()`: bumps `{user_full,global}`.
    - `stats.on_global_input_change()`: bumps `{global}`.
  - Triggers (statement-level, `after`):

| Table | insert | update | delete | truncate |
|---|---|---|---|---|
| `user_brackets` | `on_bracket_insert` (`referencing new table as new_rows`) | `on_user_input_change` | same | same |
| `user_picks` | `on_child_insert` (`new table as new_rows`) | `on_user_input_change` | same | same |
| `tournament_games` | `on_child_insert` (`new table as new_rows`) | `on_user_input_change` | same | same |
| `teams`, `rounds` | `on_user_input_change` (one trigger: `insert or update or delete`) | | | separate truncate trigger |
| `tournament_round_scoring` | `on_global_input_change` (`insert or update or delete`) | | | separate truncate trigger |

  Update/delete/truncate on the first three tables can share one trigger per table (`after update or delete` statement trigger plus a truncate trigger). Trigger names: `stats_<table>_<event>`.
  Queue inserts use `on conflict (bracket_id) do update set bracket_id = excluded.bracket_id` (row-locks an already queued bracket so the refresh claim waits for the writer).

- [ ] **Step 1: Write the failing test `26_stats_change_tracking.test.sql`**

Fixtures: year, scoring rules, rounds via `tests.create_round`, two teams, a user (`tests.create_user`), helper `pg_temp.v(source) returns bigint` reading `stats.input_versions`. Before each case read the versions into variables (temp table) and compare deltas, since other files may have bumped them. Use `delete from stats.pending_brackets` at the start (inside the test transaction) so queue assertions count only fixture ids.

Assertions (pgTAP `is`/`ok`/`has_table`):
- `has_table('stats','input_versions')`, `has_table('stats','pending_brackets')`; both seed rows exist.
- `tests.create_bracket(user, year)` -> that id is in `pending_brackets`; `global` +1; `user_full` +0.
- `tests.create_anon_bracket(...)` -> not queued; `global` +1.
- `tests.create_played_game` + `tests.create_pick` on an existing, already-claimed (deleted from queue) user bracket -> bracket queued again (from the pick insert).
- A pick on an anonymous bracket -> nothing queued.
- `persist_bracket as service_role queues the bracket`: `tests.authenticate_as_service_role()`, call `public.persist_bracket(...)` with a valid 67-game payload (reuse the `pg_temp.payload` builder pattern from `21_persist_bracket.test.sql`), `tests.clear_authentication()`; the returned id is queued exactly once; `user_full` +0.
- An anonymous `persist_bracket` -> nothing queued.
- `update public.user_brackets set score = score + 1 where id = ...` -> `user_full` +1, `global` +1.
- `delete from public.user_picks where bracket_id = ...` -> `user_full` +1.
- `update public.tournament_games set winning_team_id = ...` -> `user_full` +1.
- `update public.teams set conference_id = ...` -> `user_full` +1.
- `update public.rounds set round_name = round_name where id = ...` -> `user_full` +1.
- `update public.tournament_round_scoring set score = score where ...` (create a row first if the fixture has none) -> `global` +1, `user_full` +0.
- Deleting the user (`delete from auth.users where id = ...`) -> `user_full` +1 (cascade fires the trigger).

In `19_...`: bump `plan`, add `ok(not exists (... has_table_privilege(r, 'stats.input_versions', 'select') ...))` and the same for `stats.pending_brackets`.

- [ ] **Step 2: Run to verify it fails**

Run: `npx supabase db reset; npx supabase test db`
Expected: `26_stats_change_tracking` fails (`stats.input_versions` does not exist); all other files pass.

- [ ] **Step 3: Write migration `20261214120000_stats_change_tracking.sql`**

Tables, `revoke all ... from public, anon, authenticated, service_role` on both tables, `stats.bump_versions`, the four trigger functions with revokes, the triggers from the table above. Header comment: why triggers (catch every writer incl. cascades), why a counter row and not a sequence (visibility before commit), anonymous brackets never queued.

- [ ] **Step 4: Run to verify it passes**

Run: `npx supabase db reset; npx supabase test db`
Expected: all files pass, including 19 (new functions revoked) and 21 (`persist_bracket` still works under the triggers).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261214120000_stats_change_tracking.sql supabase/tests/database/26_stats_change_tracking.test.sql supabase/tests/database/19_stats_cron_and_privileges.test.sql
git commit -m "feat: track stats input changes with triggers (findings 28, 30)"
```

---

### Task 2: Incremental per-user refresh

**Files:**
- Create: `supabase/migrations/20261214120100_incremental_user_stats.sql`
- Create: `supabase/tests/database/27_incremental_user_stats.test.sql`
- Modify: `supabase/tests/database/12_stats_schema.test.sql`, `13_refresh_user_bracket_stats.test.sql`, `14_refresh_user_total_stats.test.sql`, `20_refresh_user_stats.test.sql`

**Interfaces:**
- Consumes (Task 1): `stats.input_versions`, `stats.pending_brackets`.
- Drops: `stats.refresh_user_bracket_stats(jsonb)`, `stats.refresh_user_total_stats(jsonb)`, `stats.refresh_user_stats()` (return type changes), `stats.inputs_fingerprint()`.
- Keeps: `stats.inputs_changed(text, jsonb)`, `stats.record_refresh(text, jsonb)`, `stats.is_first_round_upset_pick(...)`, `stats.refresh_log`.
- Produces:
  - `stats.compute_user_bracket_stats(p_bracket_ids uuid[]) returns void`: today's `user_bracket_stats` upsert; `null` = every non-anonymous bracket, otherwise only those ids (non-anonymous, existing). No delete sweep.
  - `stats.compute_user_total_stats(p_user_ids uuid[], p_year_ids uuid[]) returns void`: today's `user_total_stats` upsert minus the `ranked` CTE; `null` = all pairs, otherwise the pairs `unnest(p_user_ids, p_year_ids)` (parallel arrays). Does **not** set rank columns on insert or update, and excludes `high_score_rank`, `average_score_rank`, `champions_guessed_correctly_rank` from the guard's compared columns (add them to the subtracted key list).
  - `stats.rank_user_total_stats(p_year_ids uuid[]) returns void`: the three `rank()` windows exactly as today (`high_score desc`; `average_score` rank only when the computed average is not null, i.e. `total_brackets >= 5`, ordered `average_score desc nulls last` among those rows; `champions_guessed_correctly desc`), partitioned by `year_id`, over `user_total_stats` rows of those years (`null` = all); updates only rows whose rank tuple is distinct.
    Note: today the average rank is computed over the pre-`coalesce` average (null for < 5 brackets) but stored average is `coalesce(average_score, 0)`. Reproduce that: rank rows with `total_brackets >= 5` by `average_score desc`, others get null.
  - `stats.refresh_user_stats() returns boolean` (cron entry point; true = it computed something):
    1. `pg_advisory_xact_lock(hashtext('stats.refresh_user_stats'))`.
    2. `v := version of user_full` (read first).
    3. If `stats.inputs_changed('user_bracket_stats', jsonb_build_object('version', v))` or the same for `'user_total_stats'`: `delete from stats.pending_brackets`; `compute_user_bracket_stats(null)`; today's `user_bracket_stats` delete sweep; `compute_user_total_stats(null, null)`; today's `user_total_stats` delete sweep; `rank_user_total_stats(null)`; record `{"version": v}` for both jobs; return true.
    4. Else claim: `delete from stats.pending_brackets returning bracket_id` into an array. Empty -> return false.
    5. `compute_user_bracket_stats(ids)`; compute the distinct `(user_id, year_id)` pairs of those ids from `user_brackets` (non-anonymous); `compute_user_total_stats(users, years)`; `rank_user_total_stats(distinct years)`; record `{"version": v}` for both jobs; return true.
  - Each new function revoked.

- [ ] **Step 1: Write the failing test `27_incremental_user_stats.test.sql`**

Fixtures: two years, rounds `'1'`, `'2'`, `'finals'`; teams with conferences; users A, B, C. Brackets via `tests.create_bracket_with_score` (A: 6 brackets in year 1 so the average rank applies; B: 2 in year 1, 1 in year 2; C: 1 in year 2), played games via `tests.create_played_game` (include a first-round upset and a finals game), picks via `tests.create_pick`. Helper `pg_temp.snap()` returning `user_bracket_stats` and `user_total_stats` rows for fixture users as jsonb minus `id, created_at, updated_at`, ordered.

Assertions:
- `has_function('stats','refresh_user_stats', '{}')` and `function_returns('stats','refresh_user_stats','boolean')`; `hasnt_function('stats','inputs_fingerprint')`, `hasnt_function('stats','refresh_user_bracket_stats', array['jsonb'])`.
- Setup: `delete from stats.refresh_log where job in ('user_bracket_stats','user_total_stats')`, run `refresh_user_stats()` (full) -> true; then `refresh_user_stats()` -> false (`nothing queued returns false`), and `updated_at` of fixture stat rows unchanged.
- `incremental equals full`: add a new bracket for A in year 1 with a higher score than B's, plus picks; `refresh_user_stats()` -> true and the queue is empty; capture `snap()`; then `delete from stats.refresh_log where job in (...)`, `refresh_user_stats()`; `is(snap(), captured)`.
- `re-rank`: after that bracket, B's `high_score_rank` in year 1 changed; year 2 rows' `updated_at` unchanged by the incremental run.
- `anonymous save writes nothing`: an anonymous bracket + picks, then `refresh_user_stats()` -> false.
- `queue rows inserted after the claim survive`: queue an id with `insert into stats.pending_brackets` inside the same transaction after a run; it is still there until the next run consumes it (assert presence, run, assert absence).
- `a refresh that errors keeps the queue`: queue a bracket; in a `do` block with an exception handler (subtransaction), call `stats.refresh_user_stats()` after making it fail (e.g. `perform` it then `raise exception 'boom'` inside the same block); after the block, the id is still queued and the recorded version is unchanged.
- `deleting a user re-ranks the year on the next run`: `delete from auth.users where id = B`; run; no `user_total_stats` row for B; A's and C's ranks match a fresh full rebuild (compare `snap()` against one taken after `delete from stats.refresh_log` + run).
- `team conference change updates top_picked_conference_id`: `update public.teams set conference_id = <other>` for A's most-picked team; run (full path, since `user_full` moved) -> A's `top_picked_conference_id` is the new conference.
- `delete from stats.refresh_log forces a full rebuild`: delete a fixture row from `user_bracket_stats` by hand, delete the log rows, run -> the row is back.

Update existing files (they reference dropped functions):
- `12_stats_schema.test.sql`: remove the fingerprint cases; keep `has_table refresh_log`, keep `inputs_changed` / `record_refresh` cases using `jsonb_build_object('version', n)` literals (changed when no log row; unchanged after record; changed for another version).
- `13_...` and `14_...`: replace calls to `stats.refresh_user_bracket_stats()` / `stats.refresh_user_total_stats()` with `stats.refresh_user_stats()`; replace `delete from stats.refresh_log where job = 'x'` with deleting both per-user job rows; keep every value assertion unchanged (those pin today's calculations).
- `20_...`: assert both jobs record the same fingerprint and it equals `jsonb_build_object('version', (select version from stats.input_versions where source = 'user_full'))`.

- [ ] **Step 2: Run to verify it fails**

Run: `npx supabase db reset; npx supabase test db`
Expected: 12, 13, 14, 20, 27 fail (missing `compute_*`, wrong return type, `inputs_fingerprint` still exists); others pass.

- [ ] **Step 3: Write migration `20261214120100_incremental_user_stats.sql`**

Drop the four old functions, create the four new ones per Interfaces, revokes. Header comment explains the full/incremental split and the "read version first" ordering.

- [ ] **Step 4: Run to verify it passes**

Run: `npx supabase db reset; npx supabase test db`
Expected: all files pass. 19 still passes (cron command text unchanged, new functions revoked).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261214120100_incremental_user_stats.sql supabase/tests/database/12_stats_schema.test.sql supabase/tests/database/13_refresh_user_bracket_stats.test.sql supabase/tests/database/14_refresh_user_total_stats.test.sql supabase/tests/database/20_refresh_user_stats.test.sql supabase/tests/database/27_incremental_user_stats.test.sql
git commit -m "feat: compute per-user stats only for new brackets (finding 27)"
```

---

### Task 3: Skip checks for the global jobs

**Files:**
- Create: `supabase/migrations/20261214120200_global_stats_skip_check.sql`
- Modify: `supabase/tests/database/15_refresh_global_team_stats.test.sql`, `16_refresh_global_conference_stats.test.sql`, `17_refresh_seed_matchup_stats.test.sql`

**Interfaces:**
- Consumes (Task 1): `stats.input_versions` row `global`; `stats.inputs_changed`, `stats.record_refresh`.
- Produces: `stats.refresh_global_team_stats() returns boolean`, `stats.refresh_global_conference_stats() returns boolean`, `stats.refresh_seed_matchup_stats() returns boolean`. Each: advisory xact lock on its own name; `v := global version` (first); if not `inputs_changed('<job>', {"version": v})` return false; otherwise today's body unchanged, `record_refresh('<job>', {"version": v})`, return true. Job names: `global_team_stats`, `global_conference_stats`, `seed_matchup_stats`. `drop function` + `create function` (return type changes), revokes re-applied.

- [ ] **Step 1: Write the failing assertions** (in each of 15, 16, 17; bump `plan`)
- At the start: `delete from stats.refresh_log where job = '<job>'`; existing `lives_ok` calls become `is(stats.refresh_<x>(), true, 'first run rebuilds')`.
- `is(stats.refresh_<x>(), false, 'unchanged inputs skip')`.
- After inserting one more fixture game (or pick, for conference): `is(stats.refresh_<x>(), true, 'new game rebuilds')` and the existing value assertions still hold.
- 15 only: `update public.tournament_round_scoring ...` -> next call returns true.

- [ ] **Step 2: Run to verify it fails**

Run: `npx supabase db reset; npx supabase test db`
Expected: 15, 16, 17 fail (functions return void).

- [ ] **Step 3: Write migration `20261214120200_global_stats_skip_check.sql`** per Interfaces, copying each body from its original migration unchanged.

- [ ] **Step 4: Run to verify it passes**

Run: `npx supabase db reset; npx supabase test db`
Expected: all files pass (19's cron `results_eq` unchanged).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261214120200_global_stats_skip_check.sql supabase/tests/database/15_refresh_global_team_stats.test.sql supabase/tests/database/16_refresh_global_conference_stats.test.sql supabase/tests/database/17_refresh_seed_matchup_stats.test.sql
git commit -m "feat: skip global stats jobs when inputs are unchanged (finding 29)"
```

---

### Task 4: Types, docs, full verification

**Files:**
- Modify: `types/database.ts` (only if regeneration changes it; it should not, since only `stats` changed)
- Modify: `docs/DIAGNOSIS.md` (findings 27-30 marked fixed with this PR; "Later" row unchanged except noting stats cost done), `.claude/rules/database.md` (Stats schema section: change tracking tables, trigger functions are security definer + revoked, per-user job is incremental with full fallback, `delete from stats.refresh_log;` forces rebuilds; remove "Open stats cost follow-ups: findings 27-30"), `supabase/cron/jobs.md` (what each job checks before running)

- [ ] **Step 1: Regenerate types**

Run: `npm run db:types; git diff --stat types/database.ts`
Expected: no diff.

- [ ] **Step 2: Update the three docs** as listed above.

- [ ] **Step 3: Full verification**

Run: `npx supabase db reset; npx supabase test db; npm run db:types:check; npx tsc --noEmit; npm run lint; npx vitest run`
Expected: all pass (no app code changed, so tsc/lint/vitest are regression checks).

- [ ] **Step 4: Commit**

```bash
git add docs/DIAGNOSIS.md .claude/rules/database.md supabase/cron/jobs.md docs/superpowers/plans/2026-12-14-incremental-stats.md types/database.ts
git commit -m "docs: incremental stats (findings 27-30)"
```

- [ ] **Step 5: Hosted dry-run check before opening the PR (read-only)**

With the Supabase MCP (read-only), confirm nothing on the hosted project depends on the dropped functions: `select jobname, command from cron.job where command like '%refresh_user_bracket_stats%' or command like '%refresh_user_total_stats%' or command like '%inputs_fingerprint%'` -> no rows. Then push the branch and open the PR (migrations apply to production only on merge).
