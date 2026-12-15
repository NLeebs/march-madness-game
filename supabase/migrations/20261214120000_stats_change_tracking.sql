-- Change tracking for the incremental stats jobs (DIAGNOSIS findings 28, 30).
--
-- Why triggers: they catch every writer of the stats inputs, including ON DELETE
-- CASCADE (a deleted auth user takes its brackets, picks and games with it) and
-- direct SQL, with nothing to remember in app code.
--
-- stats.input_changes: an append-only log. A trigger adds one row for each job
-- whose inputs changed, and a job starts by deleting its own rows
-- (stats.claim_input_changes, next migration): any row deleted means "rebuild".
--   * Writers only insert, so they never wait for each other or for a job. A
--     shared counter row would make every bracket save wait for any open
--     transaction that touched a tracked table, and could deadlock with the row
--     locks and foreign-key checks of the writes themselves.
--   * A job's delete only sees committed rows, so the row of a writer that is
--     still open survives for the next run, whatever order writers commit in.
--     (That rules out "remember the highest id seen": ids are handed out before
--     commit.) If the job fails, its delete rolls back with it.
--   * Triggers must not skip the insert when a row for the job already exists: a
--     running job may have claimed that row before this writer commits.
--
-- Anonymous brackets never affect per-user stats, so they are never queued; they
-- still mark the global jobs because the global stats include them.
--
-- stats.pending_brackets: user brackets that were inserted (or got new picks or
-- games) and still need their per-user stats computed. No FK: a queued bracket
-- may be deleted before the refresh, which skips missing ids.
-- The queue inserts use a no-op DO UPDATE, not DO NOTHING: for an already queued
-- bracket DO NOTHING takes no lock, so the refresh's claiming DELETE could run before
-- the writer commits and drop the entry. DO UPDATE row-locks it, so the claim waits.

-- The triggers are statement-level, so they fire even when RLS filters out every
-- row. Without this revoke anyone with the anon key could force full rebuilds
-- with zero-row writes. The other tracked tables are already read-only to clients.
revoke insert, update, delete on table public.teams, public.rounds from anon, authenticated;

create table stats.input_changes (
  id bigint generated always as identity primary key,
  job text not null -- a stats.refresh_log job name
);
revoke all on table stats.input_changes from public, anon, authenticated, service_role;

-- Every job rebuilds once after this migration, which covers everything saved
-- before the triggers existed.
insert into stats.input_changes (job) values
  ('user_bracket_stats'), ('user_total_stats'),
  ('global_team_stats'), ('global_conference_stats'), ('seed_matchup_stats');

create table stats.pending_brackets (
  bracket_id uuid primary key
);
revoke all on table stats.pending_brackets from public, anon, authenticated, service_role;

create function stats.mark_global_jobs() returns void
language sql security definer set search_path = '' as $$
  insert into stats.input_changes (job)
  values ('global_team_stats'), ('global_conference_stats'), ('seed_matchup_stats');
$$;
revoke execute on function stats.mark_global_jobs() from public, anon, authenticated, service_role;

-- Changes the incremental per-user path can't handle: updates, deletes,
-- truncates and reference-data edits.
create function stats.mark_user_jobs() returns void
language sql security definer set search_path = '' as $$
  insert into stats.input_changes (job) values ('user_bracket_stats'), ('user_total_stats');
$$;
revoke execute on function stats.mark_user_jobs() from public, anon, authenticated, service_role;

create function stats.on_bracket_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into stats.pending_brackets (bracket_id)
  select id from new_rows where user_id is not null
  on conflict (bracket_id) do update set bracket_id = excluded.bracket_id;
  perform stats.mark_global_jobs();
  return null;
end $$;
revoke execute on function stats.on_bracket_insert() from public, anon, authenticated, service_role;

create function stats.on_child_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into stats.pending_brackets (bracket_id)
  select distinct c.bracket_id
  from new_rows c
  join public.user_brackets b on b.id = c.bracket_id
  where b.user_id is not null
  on conflict (bracket_id) do update set bracket_id = excluded.bracket_id;
  perform stats.mark_global_jobs();
  return null;
end $$;
revoke execute on function stats.on_child_insert() from public, anon, authenticated, service_role;

create function stats.on_user_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform stats.mark_user_jobs();
  perform stats.mark_global_jobs();
  return null;
end $$;
revoke execute on function stats.on_user_input_change() from public, anon, authenticated, service_role;

create function stats.on_global_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform stats.mark_global_jobs();
  return null;
end $$;
revoke execute on function stats.on_global_input_change() from public, anon, authenticated, service_role;

create trigger stats_user_brackets_insert after insert on public.user_brackets
  referencing new table as new_rows for each statement execute function stats.on_bracket_insert();
create trigger stats_user_picks_insert after insert on public.user_picks
  referencing new table as new_rows for each statement execute function stats.on_child_insert();
create trigger stats_tournament_games_insert after insert on public.tournament_games
  referencing new table as new_rows for each statement execute function stats.on_child_insert();

create trigger stats_user_brackets_change after update or delete on public.user_brackets
  for each statement execute function stats.on_user_input_change();
create trigger stats_user_brackets_truncate after truncate on public.user_brackets
  for each statement execute function stats.on_user_input_change();
create trigger stats_user_picks_change after update or delete on public.user_picks
  for each statement execute function stats.on_user_input_change();
create trigger stats_user_picks_truncate after truncate on public.user_picks
  for each statement execute function stats.on_user_input_change();
create trigger stats_tournament_games_change after update or delete on public.tournament_games
  for each statement execute function stats.on_user_input_change();
create trigger stats_tournament_games_truncate after truncate on public.tournament_games
  for each statement execute function stats.on_user_input_change();
create trigger stats_teams_change after insert or update or delete on public.teams
  for each statement execute function stats.on_user_input_change();
create trigger stats_teams_truncate after truncate on public.teams
  for each statement execute function stats.on_user_input_change();
create trigger stats_rounds_change after insert or update or delete on public.rounds
  for each statement execute function stats.on_user_input_change();
create trigger stats_rounds_truncate after truncate on public.rounds
  for each statement execute function stats.on_user_input_change();
create trigger stats_tournament_round_scoring_change after insert or update or delete on public.tournament_round_scoring
  for each statement execute function stats.on_global_input_change();
create trigger stats_tournament_round_scoring_truncate after truncate on public.tournament_round_scoring
  for each statement execute function stats.on_global_input_change();
