begin;
select plan(49);

-- Step 13 reads with the caller's session (anon key + cookie) instead of service role.
-- Every dashboard RPC must give a signed-in user the same rows as service role,
-- and a signed-in user must read their own brackets, picks and stats, and only theirs.

select tests.clear_authentication();
create temp table fx (name text primary key, id uuid);
grant all on fx to anon, authenticated, service_role;
insert into fx values
  ('ya', tests.create_year(2095)),
  ('r1', tests.create_round('1')),
  ('user_a', tests.create_user('rls-reads-a@test.dev')),
  ('user_b', tests.create_user('rls-reads-b@test.dev')),
  ('Power', tests.create_conference('rls-Power', true, 'logo-Power')),
  ('Mid', tests.create_conference('rls-Mid', false, 'logo-Mid'));
insert into fx values
  ('T0', tests.create_team('rls-T0', (select id from fx where name = 'ya'), (select id from fx where name = 'Mid'), 'logo-T0')),
  ('T1', tests.create_team('rls-T1', (select id from fx where name = 'ya'), (select id from fx where name = 'Power'), 'logo-T1')),
  ('T2', tests.create_team('rls-T2', (select id from fx where name = 'ya'), (select id from fx where name = 'Mid'), 'logo-T2')),
  ('T3', tests.create_team('rls-T3', (select id from fx where name = 'ya'), (select id from fx where name = 'Power'), 'logo-T3'));
select tests.create_scoring_rules((select id from fx where name = 'ya'));

-- metric index k, team Ti gets ((i + k) % 4) + 1
insert into public.global_team_stats
  (year_id, team_id, tournament_points_scored, championships, finals, final_fours, elite_eights,
   sweet_sixteens, second_rounds, tournament_appearances, upsets_caused, times_upset, picks)
select (select id from fx where name = 'ya'), (select id from fx where name = 'T' || i), ((i + 0) % 4) + 1, ((i + 1) % 4) + 1, ((i + 2) % 4) + 1, ((i + 3) % 4) + 1, ((i + 4) % 4) + 1, ((i + 5) % 4) + 1, ((i + 6) % 4) + 1, ((i + 7) % 4) + 1, ((i + 8) % 4) + 1, ((i + 9) % 4) + 1, ((i + 10) % 4) + 1
from generate_series(0, 3) as i;
insert into public.global_conference_stats (year_id, conference_id, wins, picks) values
  ((select id from fx where name = 'ya'), (select id from fx where name = 'Power'), 70, 10),
  ((select id from fx where name = 'ya'), (select id from fx where name = 'Mid'), 30, 50);
insert into public.seed_matchup_stats (year_id, round_id, higher_seed, lower_seed, upset_percentage) values
  ((select id from fx where name = 'ya'), (select id from fx where name = 'r1'), 1, 16, 0.05),
  ((select id from fx where name = 'ya'), (select id from fx where name = 'r1'), 8, 9, 0.40);

-- user_a: one bracket with one pick of T1
insert into fx values ('game', tests.create_game((select id from fx where name = 'ya'), (select id from fx where name = 'r1')));
insert into fx values ('bracket', tests.create_bracket((select id from fx where name = 'user_a'), (select id from fx where name = 'ya')));
select tests.create_pick((select id from fx where name = 'bracket'), (select id from fx where name = 'game'), (select id from fx where name = 'T1'), 1);
-- user_b: one bracket with one pick of T2, which user A must never see
insert into fx values ('bracket_b', tests.create_bracket((select id from fx where name = 'user_b'), (select id from fx where name = 'ya')));
select tests.create_pick((select id from fx where name = 'bracket_b'), (select id from fx where name = 'game'), (select id from fx where name = 'T2'), 2);
-- one stats row and one profile per user
insert into public.user_total_stats (user_id, year_id, total_brackets, total_picks, high_score, low_score, average_score, champions_guessed_correctly)
select (select id from fx where name = u), (select id from fx where name = 'ya'), 1, 1, 10, 10, 10, 0
from unnest(array['user_a', 'user_b']) as u;
insert into public.profiles (id, username)
select (select id from fx where name = u), 'rls-' || u
from unnest(array['user_a', 'user_b']) as u;

create temp table expected_0 as select * from public.get_most_upset_teams_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_0 to authenticated, service_role;
create temp table expected_1 as select * from public.get_teams_that_caused_most_upsets_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_1 to authenticated, service_role;
create temp table expected_2 as select * from public.get_teams_with_most_championships_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_2 to authenticated, service_role;
create temp table expected_3 as select * from public.get_teams_with_most_elite_eight_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_3 to authenticated, service_role;
create temp table expected_4 as select * from public.get_teams_with_most_final_four_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_4 to authenticated, service_role;
create temp table expected_5 as select * from public.get_teams_with_most_finals_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_5 to authenticated, service_role;
create temp table expected_6 as select * from public.get_teams_with_most_second_round_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_6 to authenticated, service_role;
create temp table expected_7 as select * from public.get_teams_with_most_sweet_sixteen_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_7 to authenticated, service_role;
create temp table expected_8 as select * from public.get_teams_with_most_tournament_appearances_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_8 to authenticated, service_role;
create temp table expected_9 as select * from public.get_top_performing_conferences_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_9 to authenticated, service_role;
create temp table expected_10 as select * from public.get_top_performing_non_power_conferences_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_10 to authenticated, service_role;
create temp table expected_11 as select * from public.get_top_performing_non_power_conference_teams_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_11 to authenticated, service_role;
create temp table expected_12 as select * from public.get_top_performing_teams_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_12 to authenticated, service_role;
create temp table expected_13 as select * from public.get_top_picked_conferences_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_13 to authenticated, service_role;
create temp table expected_14 as select * from public.get_top_picked_teams_by_year((select id from fx where name = 'ya')) with no data;
grant all on expected_14 to authenticated, service_role;
create temp table expected_15 as select * from public.get_seed_matchup_upset_percentages_by_year_and_round((select id from fx where name = 'ya'), '1') with no data;
grant all on expected_15 to authenticated, service_role;

select tests.authenticate_as_service_role();
insert into expected_0 select * from public.get_most_upset_teams_by_year((select id from fx where name = 'ya'));
insert into expected_1 select * from public.get_teams_that_caused_most_upsets_by_year((select id from fx where name = 'ya'));
insert into expected_2 select * from public.get_teams_with_most_championships_by_year((select id from fx where name = 'ya'));
insert into expected_3 select * from public.get_teams_with_most_elite_eight_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_4 select * from public.get_teams_with_most_final_four_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_5 select * from public.get_teams_with_most_finals_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_6 select * from public.get_teams_with_most_second_round_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_7 select * from public.get_teams_with_most_sweet_sixteen_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_8 select * from public.get_teams_with_most_tournament_appearances_by_year((select id from fx where name = 'ya'));
insert into expected_9 select * from public.get_top_performing_conferences_by_year((select id from fx where name = 'ya'));
insert into expected_10 select * from public.get_top_performing_non_power_conferences_by_year((select id from fx where name = 'ya'));
insert into expected_11 select * from public.get_top_performing_non_power_conference_teams_by_year((select id from fx where name = 'ya'));
insert into expected_12 select * from public.get_top_performing_teams_by_year((select id from fx where name = 'ya'));
insert into expected_13 select * from public.get_top_picked_conferences_by_year((select id from fx where name = 'ya'));
insert into expected_14 select * from public.get_top_picked_teams_by_year((select id from fx where name = 'ya'));
insert into expected_15 select * from public.get_seed_matchup_upset_percentages_by_year_and_round((select id from fx where name = 'ya'), '1');

select tests.authenticate_as((select id from fx where name = 'user_a'));
select isnt_empty('select * from expected_0', 'get_most_upset_teams_by_year fixture has rows');
select results_eq($$select * from public.get_most_upset_teams_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_0',
  'authenticated gets the same get_most_upset_teams_by_year rows as service_role');
select isnt_empty('select * from expected_1', 'get_teams_that_caused_most_upsets_by_year fixture has rows');
select results_eq($$select * from public.get_teams_that_caused_most_upsets_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_1',
  'authenticated gets the same get_teams_that_caused_most_upsets_by_year rows as service_role');
select isnt_empty('select * from expected_2', 'get_teams_with_most_championships_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_championships_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_2',
  'authenticated gets the same get_teams_with_most_championships_by_year rows as service_role');
select isnt_empty('select * from expected_3', 'get_teams_with_most_elite_eight_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_elite_eight_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_3',
  'authenticated gets the same get_teams_with_most_elite_eight_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_4', 'get_teams_with_most_final_four_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_final_four_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_4',
  'authenticated gets the same get_teams_with_most_final_four_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_5', 'get_teams_with_most_finals_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_finals_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_5',
  'authenticated gets the same get_teams_with_most_finals_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_6', 'get_teams_with_most_second_round_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_second_round_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_6',
  'authenticated gets the same get_teams_with_most_second_round_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_7', 'get_teams_with_most_sweet_sixteen_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_sweet_sixteen_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_7',
  'authenticated gets the same get_teams_with_most_sweet_sixteen_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_8', 'get_teams_with_most_tournament_appearances_by_year fixture has rows');
select results_eq($$select * from public.get_teams_with_most_tournament_appearances_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_8',
  'authenticated gets the same get_teams_with_most_tournament_appearances_by_year rows as service_role');
select isnt_empty('select * from expected_9', 'get_top_performing_conferences_by_year fixture has rows');
select results_eq($$select * from public.get_top_performing_conferences_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_9',
  'authenticated gets the same get_top_performing_conferences_by_year rows as service_role');
select isnt_empty('select * from expected_10', 'get_top_performing_non_power_conferences_by_year fixture has rows');
select results_eq($$select * from public.get_top_performing_non_power_conferences_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_10',
  'authenticated gets the same get_top_performing_non_power_conferences_by_year rows as service_role');
select isnt_empty('select * from expected_11', 'get_top_performing_non_power_conference_teams_by_year fixture has rows');
select results_eq($$select * from public.get_top_performing_non_power_conference_teams_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_11',
  'authenticated gets the same get_top_performing_non_power_conference_teams_by_year rows as service_role');
select isnt_empty('select * from expected_12', 'get_top_performing_teams_by_year fixture has rows');
select results_eq($$select * from public.get_top_performing_teams_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_12',
  'authenticated gets the same get_top_performing_teams_by_year rows as service_role');
select isnt_empty('select * from expected_13', 'get_top_picked_conferences_by_year fixture has rows');
select results_eq($$select * from public.get_top_picked_conferences_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_13',
  'authenticated gets the same get_top_picked_conferences_by_year rows as service_role');
select isnt_empty('select * from expected_14', 'get_top_picked_teams_by_year fixture has rows');
select results_eq($$select * from public.get_top_picked_teams_by_year((select id from fx where name = 'ya'))$$, 'select * from expected_14',
  'authenticated gets the same get_top_picked_teams_by_year rows as service_role');
select isnt_empty('select * from expected_15', 'get_seed_matchup_upset_percentages_by_year_and_round fixture has rows');
select results_eq($$select * from public.get_seed_matchup_upset_percentages_by_year_and_round((select id from fx where name = 'ya'), '1')$$, 'select * from expected_15',
  'authenticated gets the same get_seed_matchup_upset_percentages_by_year_and_round rows as service_role');

select results_eq('select user_id from public.user_brackets', $$values ((select id from fx where name = 'user_a'))$$,
  'user A sees only their own bracket');
select results_eq('select bracket_id from public.user_picks', $$values ((select id from fx where name = 'bracket'))$$,
  'user A sees only their own picks');
select results_eq(
  $$select team_id, pick_count from public.get_top_picked_teams_for_user_and_year((select id from fx where name = 'user_a'), (select id from fx where name = 'ya'))$$,
  $$values ((select id from fx where name = 'T1'), 1::bigint)$$,
  'user A gets own top picked teams');
select is_empty(
  $$select * from public.get_top_picked_teams_for_user_and_year((select id from fx where name = 'user_b'), (select id from fx where name = 'ya'))$$,
  'user A gets nothing from user B''s top picked teams');
select results_eq('select user_id from public.user_total_stats', $$values ((select id from fx where name = 'user_a'))$$,
  'user A sees only their own user_total_stats row');
select is(
  (select count(*) from public.user_total_stats where user_id = (select id from fx where name = 'user_a') and year_id = (select id from fx where name = 'ya')),
  1::bigint, 'user A gets exactly one own stats row for the year (the app reads it with .maybeSingle())');
select is(
  (select username::text from public.profiles where id = (select id from fx where name = 'user_a')),
  'rls-user_a', 'user A reads their own profile');
select is(
  (select count(*) from public.profiles where id in (select id from fx where name in ('user_a', 'user_b'))),
  2::bigint, 'profiles stay publicly readable (profiles_select_public)');

-- The app reads these tables with select("*"), so a column-level revoke must fail here too.
select lives_ok('select * from public.user_brackets', 'user A can select * from user_brackets (getBracketsByUserIdAndYearId)');
select lives_ok('select * from public.user_total_stats', 'user A can select * from user_total_stats (getUserTotalStatsByYearId)');
select lives_ok('select * from public.profiles', 'user A can select * from profiles (getProfileByUserId)');
select lives_ok('select * from public.years', 'user A can select * from years (getYearById)');
select lives_ok('select * from public.conferences', 'user A can select * from conferences (getConferenceById)');
select lives_ok('select * from public.teams', 'user A can select * from teams (getTeamById)');
select lives_ok('select * from public.tournament_scoring_rules', 'user A can select * from tournament_scoring_rules');

-- /api/years and /api/rounds read with the cookie-less anon client so they can be cached.
select tests.authenticate_as_anon();
select lives_ok('select id, year from public.years', 'anon can read the years columns getYears selects');
select lives_ok('select id, round_name from public.rounds', 'anon can read the rounds columns getRounds selects');

select * from finish();
rollback;
