-- Incremental per-user stats (DIAGNOSIS finding 27).
--
-- stats.refresh_user_stats() (the 30-minute cron job) used to rebuild
-- user_bracket_stats and user_total_stats for every bracket whenever the input
-- fingerprint moved, i.e. after every save. It now has two paths:
--
-- Full: when stats.input_changes has a row for either per-user job (written by
-- updates, deletes, truncates and team/round edits, see
-- 20261214120000_stats_change_tracking.sql), or a log row is missing. It clears
-- the queue, rebuilds both tables exactly as before (including the delete sweeps)
-- and re-ranks every year. `delete from stats.refresh_log;` forces this path.
--
-- Incremental: otherwise. It claims the queued brackets with one
-- `delete from stats.pending_brackets returning bracket_id` (rows queued after
-- that statement stay for the next run; an error rolls the claim back), upserts
-- user_bracket_stats for those brackets, recomputes user_total_stats for their
-- (user, year) pairs from all of those users' brackets in those years, and
-- re-ranks the affected years. Nothing queued: returns false without writing.
--
-- Order: the change rows are claimed first, before any input is read. A change
-- that commits after the claim may already be seen by the computation
-- (harmless), but its row is still there for the next run, so none is lost.
--
-- The value queries are the ones from 20261109210015 and 20261109210319 with
-- filters added; the rank() windows moved to stats.rank_user_total_stats so a
-- partial upsert never computes ranks over a partial set of rows.

drop function stats.refresh_user_stats();
drop function stats.refresh_user_bracket_stats(jsonb);
drop function stats.refresh_user_total_stats(jsonb);
drop function stats.inputs_fingerprint();
drop function stats.inputs_changed(text, jsonb);
drop function stats.record_refresh(text, jsonb);
-- refresh_log now only says that a job has run, and when.
alter table stats.refresh_log drop column fingerprint;

-- True when the job must rebuild: something changed since its last run, or it
-- has no log row. Consumes the job's change rows, so call it once per run,
-- before reading any input.
create function stats.claim_input_changes(p_job text) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  delete from stats.input_changes where job = p_job;
  return found or not exists (select 1 from stats.refresh_log where job = p_job);
end $$;
revoke execute on function stats.claim_input_changes(text) from public, anon, authenticated, service_role;

create function stats.record_refresh(p_job text) returns void
language sql security invoker set search_path = '' as $$
  insert into stats.refresh_log (job, refreshed_at)
  values (p_job, clock_timestamp())
  on conflict (job) do update set refreshed_at = excluded.refreshed_at;
$$;
revoke execute on function stats.record_refresh(text) from public, anon, authenticated, service_role;

-- user_bracket_stats for the given brackets (null = every non-anonymous
-- bracket). Ids that are anonymous or no longer exist are skipped. No delete
-- sweep; the full path in stats.refresh_user_stats does that.
create function stats.compute_user_bracket_stats(p_bracket_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  with resolved as (
    select p.bracket_id,
           p.picked_team_id,
           p.created_at,
           g.winning_team_id,
           r.round_name,
           stats.is_first_round_upset_pick(g.is_play_in, r.round_name, g.favored_team_seed,
                                           g.underdog_team_seed, p.picked_team_seed) as is_upset_pick
    from public.user_picks p
    join public.user_brackets b on b.id = p.bracket_id
    join public.tournament_games g on g.id = p.game_id
    join public.rounds r on r.id = g.round_id
    where g.winning_team_id is not null
      and b.user_id is not null
      and (p_bracket_ids is null or b.id = any(p_bracket_ids))
  ),
  agg as (
    select bracket_id,
           count(*) as games_played,
           count(*) filter (where picked_team_id = winning_team_id) as correct_picks,
           count(*) filter (where picked_team_id is not null
                              and picked_team_id <> winning_team_id) as incorrect_picks,
           count(*) filter (where is_upset_pick) as upsets_picked,
           count(*) filter (where is_upset_pick
                              and picked_team_id = winning_team_id) as upsets_correct
    from resolved
    group by bracket_id
  ),
  champ as (
    select distinct on (bracket_id)
           bracket_id,
           picked_team_id as champion_picked_team_id,
           coalesce(picked_team_id = winning_team_id, false) as champion_correct
    from resolved
    where round_name = 'finals'
    order by bracket_id, created_at desc nulls last
  )
  insert into public.user_bracket_stats as s
    (bracket_id, user_id, year_id, games_played, correct_picks, incorrect_picks,
     first_round_upsets_picked, first_round_upsets_correct,
     champion_picked_team_id, champion_correct)
  select b.id, b.user_id, b.year_id,
         coalesce(a.games_played, 0),
         coalesce(a.correct_picks, 0),
         coalesce(a.incorrect_picks, 0),
         coalesce(a.upsets_picked, 0),
         coalesce(a.upsets_correct, 0),
         c.champion_picked_team_id,
         coalesce(c.champion_correct, false)
  from public.user_brackets b
  left join agg a on a.bracket_id = b.id
  left join champ c on c.bracket_id = b.id
  where b.user_id is not null
    and (p_bracket_ids is null or b.id = any(p_bracket_ids))
  on conflict (bracket_id) do update set
    user_id = excluded.user_id,
    year_id = excluded.year_id,
    games_played = excluded.games_played,
    correct_picks = excluded.correct_picks,
    incorrect_picks = excluded.incorrect_picks,
    first_round_upsets_picked = excluded.first_round_upsets_picked,
    first_round_upsets_correct = excluded.first_round_upsets_correct,
    champion_picked_team_id = excluded.champion_picked_team_id,
    champion_correct = excluded.champion_correct
  where (s.user_id, s.year_id, s.games_played, s.correct_picks, s.incorrect_picks,
         s.first_round_upsets_picked, s.first_round_upsets_correct,
         s.champion_picked_team_id, s.champion_correct)
        is distinct from
        (excluded.user_id, excluded.year_id, excluded.games_played, excluded.correct_picks,
         excluded.incorrect_picks, excluded.first_round_upsets_picked,
         excluded.first_round_upsets_correct, excluded.champion_picked_team_id,
         excluded.champion_correct);
end $$;

revoke execute on function stats.compute_user_bracket_stats(uuid[])
  from public, anon, authenticated, service_role;

-- user_total_stats for the (user, year) pairs unnest(p_user_ids, p_year_ids)
-- (parallel arrays; null = every pair), reading all of each pair's brackets.
-- Never writes the rank columns: stats.rank_user_total_stats does.
create function stats.compute_user_total_stats(p_user_ids uuid[], p_year_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  with brackets as (
    select b.id, b.user_id, b.year_id, b.score, b.created_at,
           row_number() over (partition by b.user_id, b.year_id
                              order by b.created_at desc nulls last, b.id desc) as recency
    from public.user_brackets b
    where b.user_id is not null
      -- The = any() filters let the planner use user_brackets_user_id_year_id_idx
      -- (an IN subquery under OR stays a per-row filter over a seq scan); the
      -- pair check then drops the cross-product pairs they also let through.
      and (p_user_ids is null or b.user_id = any(p_user_ids))
      and (p_year_ids is null or b.year_id = any(p_year_ids))
      and (p_user_ids is null
           or (b.user_id, b.year_id) in (select u, y from unnest(p_user_ids, p_year_ids) as p(u, y)))
  ),
  totals as (
    select user_id, year_id,
           count(*) as total_brackets,
           max(score) as high_score,
           min(score) as low_score,
           case when count(*) >= 5 then round(avg(score)) end as average_score,
           case when count(*) >= 5 then round(avg(score) filter (where recency <= 3)) else 0 end
             as last_three_average_score,
           case when count(*) >= 10 then round(avg(score) filter (where recency <= 10)) else 0 end
             as last_ten_average_score
    from brackets
    group by user_id, year_id
  ),
  resolved as (
    select b.user_id, b.year_id, b.created_at as bracket_created_at,
           p.picked_team_id, p.created_at as pick_created_at,
           t.conference_id,
           r.round_name,
           (p.picked_team_id = g.winning_team_id) is true as is_correct,
           (r.round_name = '1' and g.is_play_in is not true) as is_round_one,
           stats.is_first_round_upset_pick(g.is_play_in, r.round_name, g.favored_team_seed,
                                           g.underdog_team_seed, p.picked_team_seed) as is_upset_pick
    from public.user_picks p
    join brackets b on b.id = p.bracket_id
    join public.tournament_games g on g.id = p.game_id
    join public.rounds r on r.id = g.round_id
    left join public.teams t on t.id = p.picked_team_id
    where g.winning_team_id is not null
  ),
  pick_agg as (
    select user_id, year_id,
           count(*) as total_picks,
           count(*) filter (where is_correct) as total_correct_picks,
           count(*) filter (where is_round_one) as total_round_ones_picked,
           count(*) filter (where is_round_one and is_correct) as round_ones_correct,
           count(*) filter (where round_name = '2') as total_round_twos_picked,
           count(*) filter (where round_name = '2' and is_correct) as round_twos_correct,
           count(*) filter (where round_name = 'sweet sixteen') as total_sweet_sixteens_picked,
           count(*) filter (where round_name = 'sweet sixteen' and is_correct) as sweet_sixteens_correct,
           count(*) filter (where round_name = 'elite eight') as total_elite_eights_picked,
           count(*) filter (where round_name = 'elite eight' and is_correct) as elite_eights_correct,
           count(*) filter (where round_name = 'final four') as total_final_fours_picked,
           count(*) filter (where round_name = 'final four' and is_correct) as final_fours_correct,
           count(*) filter (where round_name = 'finals') as total_champions_picked,
           count(*) filter (where round_name = 'finals' and is_correct) as champions_correct,
           count(*) filter (where is_upset_pick) as upsets_picked,
           count(*) filter (where is_upset_pick and is_correct) as upsets_correct
    from resolved
    group by user_id, year_id
  ),
  top_champion as (
    select distinct on (user_id, year_id)
           user_id, year_id, picked_team_id as team_id, count(*) as picks
    from resolved
    where round_name = 'finals' and picked_team_id is not null
    group by user_id, year_id, picked_team_id
    order by user_id, year_id, count(*) desc,
             max(pick_created_at) desc nulls last,
             max(bracket_created_at) desc nulls last,
             picked_team_id asc
  ),
  top_conference as (
    select distinct on (user_id, year_id)
           user_id, year_id, conference_id, count(*) as picks
    from resolved
    where conference_id is not null
    group by user_id, year_id, conference_id
    order by user_id, year_id, count(*) desc,
             max(pick_created_at) desc nulls last,
             max(bracket_created_at) desc nulls last,
             conference_id asc
  ),
  combined as (
    select t.*,
           coalesce(a.total_picks, 0) as total_picks,
           coalesce(a.total_correct_picks, 0) as total_correct_picks,
           coalesce(a.total_round_ones_picked, 0) as total_round_ones_picked,
           coalesce(a.round_ones_correct, 0) as round_ones_correct,
           coalesce(a.total_round_twos_picked, 0) as total_round_twos_picked,
           coalesce(a.round_twos_correct, 0) as round_twos_correct,
           coalesce(a.total_sweet_sixteens_picked, 0) as total_sweet_sixteens_picked,
           coalesce(a.sweet_sixteens_correct, 0) as sweet_sixteens_correct,
           coalesce(a.total_elite_eights_picked, 0) as total_elite_eights_picked,
           coalesce(a.elite_eights_correct, 0) as elite_eights_correct,
           coalesce(a.total_final_fours_picked, 0) as total_final_fours_picked,
           coalesce(a.final_fours_correct, 0) as final_fours_correct,
           coalesce(a.total_champions_picked, 0) as total_champions_picked,
           coalesce(a.champions_correct, 0) as champions_correct,
           coalesce(a.upsets_picked, 0) as upsets_picked,
           coalesce(a.upsets_correct, 0) as upsets_correct,
           tc.team_id as top_picked_champion_id,
           tc.picks as total_top_picked_champion_picks,
           tf.conference_id as top_picked_conference_id,
           tf.picks as total_top_picked_conference_picks
    from totals t
    left join pick_agg a on a.user_id = t.user_id and a.year_id = t.year_id
    left join top_champion tc on tc.user_id = t.user_id and tc.year_id = t.year_id
    left join top_conference tf on tf.user_id = t.user_id and tf.year_id = t.year_id
  )
  insert into public.user_total_stats as s
    (user_id, year_id, total_brackets, high_score, low_score,
     average_score, last_three_average_score, last_ten_average_score,
     total_picks, total_correct_picks, correct_pick_percentage,
     total_round_ones_picked, rounds_ones_guessed_correctly, round_one_correct_percentage,
     total_round_twos_picked, round_twos_guessed_correctly, round_two_correct_percentage,
     total_sweet_sixteens_picked, sweet_sixteens_guessed_correctly, sweet_sixteen_correct_percentage,
     total_elite_eights_picked, elite_eights_guessed_correctly, elite_eight_correct_percentage,
     total_final_fours_picked, final_fours_guessed_correctly, final_four_correct_percentage,
     champions_guessed_correctly, champion_correct_percentage,
     total_first_round_upsets_picked, total_first_round_upsets_correct,
     first_round_upsets_correct_percentage,
     top_picked_champion_id, total_top_picked_champion_picks,
     top_picked_conference_id, total_top_picked_conference_picks)
  select user_id, year_id, total_brackets, high_score, low_score,
         coalesce(average_score, 0),
         last_three_average_score, last_ten_average_score,
         total_picks, total_correct_picks,
         case when total_picks = 0 then 0
              else round(100.0 * total_correct_picks / total_picks, 1) end,
         total_round_ones_picked, round_ones_correct,
         case when total_round_ones_picked = 0 then 0
              else round(100.0 * round_ones_correct / total_round_ones_picked, 1) end,
         total_round_twos_picked, round_twos_correct,
         case when total_round_twos_picked = 0 then 0
              else round(100.0 * round_twos_correct / total_round_twos_picked, 1) end,
         total_sweet_sixteens_picked, sweet_sixteens_correct,
         case when total_sweet_sixteens_picked = 0 then 0
              else round(100.0 * sweet_sixteens_correct / total_sweet_sixteens_picked, 1) end,
         total_elite_eights_picked, elite_eights_correct,
         case when total_elite_eights_picked = 0 then 0
              else round(100.0 * elite_eights_correct / total_elite_eights_picked, 1) end,
         total_final_fours_picked, final_fours_correct,
         case when total_final_fours_picked = 0 then 0
              else round(100.0 * final_fours_correct / total_final_fours_picked, 1) end,
         champions_correct,
         case when total_champions_picked = 0 then 0
              else round(100.0 * champions_correct / total_champions_picked, 1) end,
         upsets_picked, upsets_correct,
         case when upsets_picked = 0 then 0
              else round(100.0 * upsets_correct / upsets_picked, 1) end,
         top_picked_champion_id, total_top_picked_champion_picks,
         top_picked_conference_id, total_top_picked_conference_picks
  from combined
  on conflict (user_id, year_id) do update set
    total_brackets = excluded.total_brackets,
    high_score = excluded.high_score,
    low_score = excluded.low_score,
    average_score = excluded.average_score,
    last_three_average_score = excluded.last_three_average_score,
    last_ten_average_score = excluded.last_ten_average_score,
    total_picks = excluded.total_picks,
    total_correct_picks = excluded.total_correct_picks,
    correct_pick_percentage = excluded.correct_pick_percentage,
    total_round_ones_picked = excluded.total_round_ones_picked,
    rounds_ones_guessed_correctly = excluded.rounds_ones_guessed_correctly,
    round_one_correct_percentage = excluded.round_one_correct_percentage,
    total_round_twos_picked = excluded.total_round_twos_picked,
    round_twos_guessed_correctly = excluded.round_twos_guessed_correctly,
    round_two_correct_percentage = excluded.round_two_correct_percentage,
    total_sweet_sixteens_picked = excluded.total_sweet_sixteens_picked,
    sweet_sixteens_guessed_correctly = excluded.sweet_sixteens_guessed_correctly,
    sweet_sixteen_correct_percentage = excluded.sweet_sixteen_correct_percentage,
    total_elite_eights_picked = excluded.total_elite_eights_picked,
    elite_eights_guessed_correctly = excluded.elite_eights_guessed_correctly,
    elite_eight_correct_percentage = excluded.elite_eight_correct_percentage,
    total_final_fours_picked = excluded.total_final_fours_picked,
    final_fours_guessed_correctly = excluded.final_fours_guessed_correctly,
    final_four_correct_percentage = excluded.final_four_correct_percentage,
    champions_guessed_correctly = excluded.champions_guessed_correctly,
    champion_correct_percentage = excluded.champion_correct_percentage,
    total_first_round_upsets_picked = excluded.total_first_round_upsets_picked,
    total_first_round_upsets_correct = excluded.total_first_round_upsets_correct,
    first_round_upsets_correct_percentage = excluded.first_round_upsets_correct_percentage,
    top_picked_champion_id = excluded.top_picked_champion_id,
    total_top_picked_champion_picks = excluded.total_top_picked_champion_picks,
    top_picked_conference_id = excluded.top_picked_conference_id,
    total_top_picked_conference_picks = excluded.total_top_picked_conference_picks
  -- skip rows whose stat columns are unchanged (keys, timestamps and ranks
  -- excluded; stats.rank_user_total_stats owns the ranks)
  where to_jsonb(s) - '{id,user_id,year_id,created_at,updated_at,high_score_rank,average_score_rank,champions_guessed_correctly_rank}'::text[]
        is distinct from
        to_jsonb(excluded) - '{id,user_id,year_id,created_at,updated_at,high_score_rank,average_score_rank,champions_guessed_correctly_rank}'::text[];
end $$;

revoke execute on function stats.compute_user_total_stats(uuid[], uuid[])
  from public, anon, authenticated, service_role;

-- Per-year ranks over the user_total_stats rows of the given years (null = all).
-- Same windows as before: the average rank only for rows with at least 5
-- brackets (their stored average is real; below 5 it is stored as 0 and the
-- rank is null). Only rows whose ranks change are written.
create function stats.rank_user_total_stats(p_year_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  with ranked as (
    select s.id,
           rank() over (partition by s.year_id order by s.high_score desc) as high_score_rank,
           case when s.total_brackets >= 5
                then rank() over (partition by s.year_id
                                  order by case when s.total_brackets >= 5 then s.average_score end
                                           desc nulls last)
           end as average_score_rank,
           rank() over (partition by s.year_id order by s.champions_guessed_correctly desc)
             as champions_rank
    from public.user_total_stats s
    where p_year_ids is null or s.year_id = any(p_year_ids)
  )
  update public.user_total_stats s set
    high_score_rank = r.high_score_rank,
    average_score_rank = r.average_score_rank,
    champions_guessed_correctly_rank = r.champions_rank
  from ranked r
  where r.id = s.id
    and (s.high_score_rank, s.average_score_rank, s.champions_guessed_correctly_rank)
        is distinct from
        (r.high_score_rank::numeric, r.average_score_rank::numeric, r.champions_rank::numeric);
end $$;

revoke execute on function stats.rank_user_total_stats(uuid[])
  from public, anon, authenticated, service_role;

-- The cron entry point. Returns true when it computed something.
create function stats.refresh_user_stats() returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_brackets_changed boolean;
  v_totals_changed boolean;
  v_ids uuid[];
  v_user_ids uuid[];
  v_year_ids uuid[];
begin
  -- a manual run must not overlap the cron run
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('stats.refresh_user_stats'));

  -- claim before reading any input (see header); both claims must run
  v_brackets_changed := stats.claim_input_changes('user_bracket_stats');
  v_totals_changed := stats.claim_input_changes('user_total_stats');

  if v_brackets_changed or v_totals_changed then
    -- the rebuild covers everything queued so far; later saves stay queued
    delete from stats.pending_brackets;

    perform stats.compute_user_bracket_stats(null);
    delete from public.user_bracket_stats s
    where not exists (
      select 1 from public.user_brackets b
      where b.id = s.bracket_id and b.user_id is not null);

    perform stats.compute_user_total_stats(null, null);
    delete from public.user_total_stats s
    where not exists (
      select 1 from public.user_brackets b
      where b.user_id = s.user_id and b.year_id = s.year_id);

    perform stats.rank_user_total_stats(null);
  else
    with claimed as (
      delete from stats.pending_brackets returning bracket_id
    )
    select array_agg(bracket_id) into v_ids from claimed;

    if v_ids is null then
      return false;
    end if;

    perform stats.compute_user_bracket_stats(v_ids);

    select array_agg(p.user_id), array_agg(p.year_id) into v_user_ids, v_year_ids
    from (select distinct b.user_id, b.year_id
          from public.user_brackets b
          where b.id = any(v_ids) and b.user_id is not null) p;

    -- null would mean "every pair": skip when no claimed bracket still exists
    if v_user_ids is not null then
      perform stats.compute_user_total_stats(v_user_ids, v_year_ids);
      perform stats.rank_user_total_stats(array(select distinct unnest(v_year_ids)));
    end if;
  end if;

  perform stats.record_refresh('user_bracket_stats');
  perform stats.record_refresh('user_total_stats');
  return true;
end $$;

revoke execute on function stats.refresh_user_stats()
  from public, anon, authenticated, service_role;
