-- Skip checks for the global stats jobs (DIAGNOSIS finding 29).
--
-- refresh_global_team_stats, refresh_global_conference_stats and
-- refresh_seed_matchup_stats now return boolean: false when the 'global' input
-- version (bumped by the statement triggers in 20261214120000) equals the value
-- recorded after the job's last run, true after a rebuild. The bodies are the
-- originals, unchanged. The version is read first, before any input, and that
-- value is recorded, so a change that commits mid-run is picked up next time.
-- A missing log row (or `delete from stats.refresh_log;`) forces a rebuild.

drop function stats.refresh_global_team_stats();

create function stats.refresh_global_team_stats() returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v bigint;
begin
  -- a manual run must not overlap the cron run
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('stats.refresh_global_team_stats'));

  -- read the version before any input (see header)
  select iv.version into v from stats.input_versions iv where iv.source = 'global';
  if v is null then
    raise exception 'stats.input_versions has no global row';
  end if;

  if not stats.inputs_changed('global_team_stats', pg_catalog.jsonb_build_object('version', v)) then
    return false;
  end if;

  with latest_score as (
    select distinct on (round_id) round_id, score
    from public.tournament_round_scoring
    order by round_id, created_at desc
  ),
  team_games as (
    select t.team_id,
           r.round_name,
           g.is_play_in is true as is_play_in,
           g.winning_team_id is not null as resolved,
           g.winning_team_id = t.team_id as won,
           (g.winning_team_id = t.team_id
             and g.favored_team_seed <> g.underdog_team_seed
             and t.is_underdog) as caused_upset,
           (g.winning_team_id is not null
             and g.winning_team_id <> t.team_id
             and g.favored_team_seed <> g.underdog_team_seed
             and t.is_favored) as was_upset,
           coalesce(ls.score, 0) as score
    from public.tournament_games g
    join public.rounds r on r.id = g.round_id
    left join latest_score ls on ls.round_id = g.round_id
    cross join lateral (values
      (g.favored_team_id, true, false),
      (g.underdog_team_id, false, true)
    ) t(team_id, is_favored, is_underdog)
    where t.team_id is not null
  ),
  game_agg as (
    select team_id,
           coalesce(sum(score) filter (where won and not is_play_in), 0) as points,
           count(*) filter (where won and round_name = 'finals') as championships,
           count(*) filter (where round_name = '2') as second_rounds,
           count(*) filter (where round_name = 'sweet sixteen') as sweet_sixteens,
           count(*) filter (where round_name = 'elite eight') as elite_eights,
           count(*) filter (where round_name = 'final four') as final_fours,
           count(*) filter (where round_name = 'finals') as finals,
           count(*) filter (where round_name = '1' and not is_play_in)
             + count(*) filter (where round_name = '1' and is_play_in
                                  and resolved and not won) as appearances,
           count(*) filter (where caused_upset and not is_play_in) as upsets_caused,
           count(*) filter (where was_upset and not is_play_in) as times_upset
    from team_games
    group by team_id
  ),
  pick_agg as (
    select picked_team_id as team_id, count(*) as picks
    from public.user_picks
    where picked_team_id is not null
    group by picked_team_id
  )
  insert into public.global_team_stats as s
    (year_id, team_id, picks, tournament_points_scored, championships, finals,
     final_fours, elite_eights, sweet_sixteens, second_rounds,
     tournament_appearances, upsets_caused, times_upset)
  select t.year_id, t.id,
         coalesce(p.picks, 0),
         coalesce(a.points, 0),
         coalesce(a.championships, 0),
         coalesce(a.finals, 0),
         coalesce(a.final_fours, 0),
         coalesce(a.elite_eights, 0),
         coalesce(a.sweet_sixteens, 0),
         coalesce(a.second_rounds, 0),
         coalesce(a.appearances, 0),
         coalesce(a.upsets_caused, 0),
         coalesce(a.times_upset, 0)
  from public.teams t
  left join game_agg a on a.team_id = t.id
  left join pick_agg p on p.team_id = t.id
  on conflict (year_id, team_id) do update set
    picks = excluded.picks,
    tournament_points_scored = excluded.tournament_points_scored,
    championships = excluded.championships,
    finals = excluded.finals,
    final_fours = excluded.final_fours,
    elite_eights = excluded.elite_eights,
    sweet_sixteens = excluded.sweet_sixteens,
    second_rounds = excluded.second_rounds,
    tournament_appearances = excluded.tournament_appearances,
    upsets_caused = excluded.upsets_caused,
    times_upset = excluded.times_upset
  where (s.picks, s.tournament_points_scored, s.championships, s.finals, s.final_fours,
         s.elite_eights, s.sweet_sixteens, s.second_rounds, s.tournament_appearances,
         s.upsets_caused, s.times_upset)
        is distinct from
        (excluded.picks, excluded.tournament_points_scored, excluded.championships,
         excluded.finals, excluded.final_fours, excluded.elite_eights, excluded.sweet_sixteens,
         excluded.second_rounds, excluded.tournament_appearances, excluded.upsets_caused,
         excluded.times_upset);

  perform stats.record_refresh('global_team_stats', pg_catalog.jsonb_build_object('version', v));
  return true;
end $$;

revoke execute on function stats.refresh_global_team_stats()
  from public, anon, authenticated, service_role;

drop function stats.refresh_global_conference_stats();

create function stats.refresh_global_conference_stats() returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v bigint;
begin
  -- a manual run must not overlap the cron run
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('stats.refresh_global_conference_stats'));

  -- read the version before any input (see header)
  select iv.version into v from stats.input_versions iv where iv.source = 'global';
  if v is null then
    raise exception 'stats.input_versions has no global row';
  end if;

  if not stats.inputs_changed('global_conference_stats', pg_catalog.jsonb_build_object('version', v)) then
    return false;
  end if;

  with team_results as (
    select t.team_id,
           (g.winning_team_id = t.team_id) as won
    from public.tournament_games g
    cross join lateral (values (g.favored_team_id), (g.underdog_team_id)) t(team_id)
    where g.winning_team_id is not null
      and t.team_id is not null
  ),
  result_agg as (
    select tm.year_id, tm.conference_id,
           count(*) filter (where r.won) as wins,
           count(*) filter (where not r.won) as losses
    from team_results r
    join public.teams tm on tm.id = r.team_id
    where tm.conference_id is not null
    group by tm.year_id, tm.conference_id
  ),
  pick_agg as (
    select tm.year_id, tm.conference_id, count(*) as picks
    from public.user_picks p
    join public.teams tm on tm.id = p.picked_team_id
    where tm.conference_id is not null
    group by tm.year_id, tm.conference_id
  ),
  conf_stats as (
    select coalesce(r.year_id, p.year_id) as year_id,
           coalesce(r.conference_id, p.conference_id) as conference_id,
           coalesce(p.picks, 0)::int as picks,
           coalesce(r.wins, 0)::int as wins,
           coalesce(r.losses, 0)::int as losses
    from result_agg r
    full join pick_agg p on p.year_id = r.year_id and p.conference_id = r.conference_id
  ),
  upserted as (
    insert into public.global_conference_stats as s (year_id, conference_id, picks, wins, losses)
    select year_id, conference_id, picks, wins, losses from conf_stats
    on conflict (year_id, conference_id) do update set
      picks = excluded.picks,
      wins = excluded.wins,
      losses = excluded.losses
    where (s.picks, s.wins, s.losses)
          is distinct from
          (excluded.picks, excluded.wins, excluded.losses)
    returning id
  )
  delete from public.global_conference_stats s
  where not exists (
    select 1 from conf_stats c
    where c.year_id = s.year_id and c.conference_id = s.conference_id);

  perform stats.record_refresh('global_conference_stats', pg_catalog.jsonb_build_object('version', v));
  return true;
end $$;

revoke execute on function stats.refresh_global_conference_stats()
  from public, anon, authenticated, service_role;

drop function stats.refresh_seed_matchup_stats();

create function stats.refresh_seed_matchup_stats() returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v bigint;
begin
  -- a manual run must not overlap the cron run
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('stats.refresh_seed_matchup_stats'));

  -- read the version before any input (see header)
  select iv.version into v from stats.input_versions iv where iv.source = 'global';
  if v is null then
    raise exception 'stats.input_versions has no global row';
  end if;

  if not stats.inputs_changed('seed_matchup_stats', pg_catalog.jsonb_build_object('version', v)) then
    return false;
  end if;

  with matchups as (
    select g.year_id, g.round_id,
           g.favored_team_seed as higher_seed,
           g.underdog_team_seed as lower_seed,
           (count(*) filter (where g.winning_team_id = g.favored_team_id))::int as higher_seed_wins,
           (count(*) filter (where g.winning_team_id = g.underdog_team_id))::int as lower_seed_wins
    from public.tournament_games g
    where g.winning_team_id is not null
      and g.is_play_in is not true
      and g.favored_team_seed is not null
      and g.underdog_team_seed is not null
    group by g.year_id, g.round_id, g.favored_team_seed, g.underdog_team_seed
  ),
  computed as (
    select year_id, round_id, higher_seed, lower_seed, higher_seed_wins, lower_seed_wins,
           higher_seed_wins + lower_seed_wins as total_games,
           case when higher_seed_wins + lower_seed_wins = 0 then 0
                else round(100.0 * lower_seed_wins / (higher_seed_wins + lower_seed_wins), 1)
           end as upset_percentage
    from matchups
  ),
  upserted as (
    insert into public.seed_matchup_stats as s
      (year_id, round_id, higher_seed, lower_seed, higher_seed_wins, lower_seed_wins, total_games, upset_percentage)
    select year_id, round_id, higher_seed, lower_seed, higher_seed_wins, lower_seed_wins, total_games, upset_percentage
    from computed
    on conflict (year_id, round_id, higher_seed, lower_seed) do update set
      higher_seed_wins = excluded.higher_seed_wins,
      lower_seed_wins = excluded.lower_seed_wins,
      total_games = excluded.total_games,
      upset_percentage = excluded.upset_percentage
    where (s.higher_seed_wins, s.lower_seed_wins, s.total_games, s.upset_percentage)
          is distinct from
          (excluded.higher_seed_wins, excluded.lower_seed_wins, excluded.total_games,
           excluded.upset_percentage)
    returning id
  )
  delete from public.seed_matchup_stats s
  where not exists (
    select 1 from computed c
    where c.year_id = s.year_id and c.round_id = s.round_id
      and c.higher_seed = s.higher_seed and c.lower_seed = s.lower_seed);

  perform stats.record_refresh('seed_matchup_stats', pg_catalog.jsonb_build_object('version', v));
  return true;
end $$;

revoke execute on function stats.refresh_seed_matchup_stats()
  from public, anon, authenticated, service_role;
