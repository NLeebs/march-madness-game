-- Change tracking for the incremental stats jobs (DIAGNOSIS findings 28, 30).
--
-- Why triggers: they catch every writer of the stats inputs, including ON DELETE
-- CASCADE (a deleted auth user takes its brackets, picks and games with it) and
-- direct SQL, with nothing to remember in app code.
--
-- Why a counter row and not a sequence: a sequence's nextval is visible before
-- the writing transaction commits, so a refresh could record a value whose
-- writer has not committed yet. A bump is an UPDATE of a counter row, which
-- (like the rest of the writer's changes) is invisible to other transactions
-- until the writer commits, so a refresh's plain select of the row (MVCC, no
-- lock) only ever sees committed bumps. The refresh reads the version before
-- any input, so a writer that commits after that read is either already seen
-- by the computation or leaves a newer version (or a queued bracket) for the
-- next run. The UPDATE's row lock serializes concurrent writers until commit
-- (keep those transactions short).
--
-- Anonymous brackets never affect per-user stats, so they are never queued; they
-- still bump the 'global' counter because the global stats include them.
--
-- stats.input_versions: 'user_full' moves on any change that needs a full
-- per-user recompute (updates, deletes, truncates, reference-data edits);
-- 'global' moves on any change to the global stats inputs.
-- stats.pending_brackets: user brackets that were inserted (or got new picks or
-- games) and still need their per-user stats computed. No FK: a queued bracket
-- may be deleted before the refresh, which skips missing ids.
-- The queue inserts use a no-op DO UPDATE, not DO NOTHING: for an already queued
-- bracket DO NOTHING takes no lock, so the refresh's claiming DELETE could run before
-- the writer commits and drop the entry. DO UPDATE row-locks it, so the claim waits.

create table stats.input_versions (
  source text primary key,
  version bigint not null default 0
);
insert into stats.input_versions (source) values ('user_full'), ('global');
revoke all on table stats.input_versions from public, anon, authenticated, service_role;

create table stats.pending_brackets (
  bracket_id uuid primary key
);
revoke all on table stats.pending_brackets from public, anon, authenticated, service_role;

create function stats.bump_versions(p_sources text[]) returns void
language sql security definer set search_path = '' as $$
  update stats.input_versions set version = version + 1 where source = any(p_sources);
$$;
revoke execute on function stats.bump_versions(text[]) from public, anon, authenticated, service_role;

create function stats.on_bracket_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into stats.pending_brackets (bracket_id)
  select id from new_rows where user_id is not null
  on conflict (bracket_id) do update set bracket_id = excluded.bracket_id;
  perform stats.bump_versions(array['global']);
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
  perform stats.bump_versions(array['global']);
  return null;
end $$;
revoke execute on function stats.on_child_insert() from public, anon, authenticated, service_role;

create function stats.on_user_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform stats.bump_versions(array['user_full', 'global']);
  return null;
end $$;
revoke execute on function stats.on_user_input_change() from public, anon, authenticated, service_role;

create function stats.on_global_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform stats.bump_versions(array['global']);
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
