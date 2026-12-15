begin;
select plan(38);

select tests.clear_authentication();

select has_table('stats', 'input_changes', 'stats.input_changes exists');
select has_table('stats', 'pending_brackets', 'stats.pending_brackets exists');
select hasnt_table('stats', 'input_versions', 'there is no shared counter row for writers to queue up on');

-- every stats trigger, by table (these tables have no other user triggers)
select triggers_are('public', 'user_brackets',
  array['stats_user_brackets_insert', 'stats_user_brackets_change', 'stats_user_brackets_truncate'],
  'user_brackets has exactly the stats triggers');
select triggers_are('public', 'user_picks',
  array['stats_user_picks_insert', 'stats_user_picks_change', 'stats_user_picks_truncate'],
  'user_picks has exactly the stats triggers');
select triggers_are('public', 'tournament_games',
  array['stats_tournament_games_insert', 'stats_tournament_games_change', 'stats_tournament_games_truncate'],
  'tournament_games has exactly the stats triggers');
select triggers_are('public', 'teams',
  array['stats_teams_change', 'stats_teams_truncate'],
  'teams has exactly the stats triggers');
select triggers_are('public', 'rounds',
  array['stats_rounds_change', 'stats_rounds_truncate'],
  'rounds has exactly the stats triggers');
select triggers_are('public', 'tournament_round_scoring',
  array['stats_tournament_round_scoring_change', 'stats_tournament_round_scoring_truncate'],
  'tournament_round_scoring has exactly the stats triggers');

create temp table fx (name text primary key, id uuid);
grant all on fx to anon, authenticated, service_role;
insert into fx values
  ('user_a', tests.create_user('ct-a@test.dev')),
  ('user_b', tests.create_user('ct-b@test.dev')),
  ('y1', tests.create_year(2095)),
  ('conf', tests.create_conference('CT Conf', false)),
  ('conf2', tests.create_conference('CT Conf 2', false)),
  ('r1', tests.create_round('ct round 1')),
  ('r2', tests.create_round('ct round 2'));
insert into fx values
  ('rules1', tests.create_scoring_rules((select id from fx where name = 'y1'))),
  ('t1', tests.create_team('CT Team 1', (select id from fx where name = 'y1'), (select id from fx where name = 'conf'))),
  ('t2', tests.create_team('CT Team 2', (select id from fx where name = 'y1'), (select id from fx where name = 'conf')));

-- other files may have left change rows, so clear them before each case
create function pg_temp.snap() returns void language sql as $$
  delete from stats.input_changes;
$$;
-- change rows waiting for one per-user job ('user') or one global job ('global')
create function pg_temp.d(p_kind text) returns bigint language sql as $$
  select count(*) from stats.input_changes
  where job = case p_kind when 'user' then 'user_bracket_stats' when 'global' then 'global_team_stats' end;
$$;
create function pg_temp.marked_jobs() returns text[] language sql as $$
  select array_agg(distinct job order by job) from stats.input_changes;
$$;

create function pg_temp.payload(p_owner uuid, p_anon uuid, p_rules uuid, p_games int, p_team uuid)
returns jsonb language sql as $$
  select jsonb_build_object(
    'bracket', jsonb_build_object(
      'user_id', p_owner, 'anon_user_id', p_anon,
      'year_id', (select id from fx where name = 'y1'),
      'tournament_scoring_rules_id', p_rules, 'score', 630),
    'games', (
      select coalesce(jsonb_agg(
        case when g <= 4 then jsonb_build_object(
          'round_id', (select id from fx where name = 'r1'), 'is_play_in', true,
          'favored_team_id', (select id from fx where name = 't1'), 'favored_team_seed', 11, 'favored_team_score', 66,
          'underdog_team_id', p_team, 'underdog_team_seed', 11, 'underdog_team_score', 61,
          'winning_team_id', (select id from fx where name = 't1'),
          'pick', null)
        else jsonb_build_object(
          'round_id', (select id from fx where name = 'r2'), 'is_play_in', false,
          'favored_team_id', (select id from fx where name = 't1'), 'favored_team_seed', 1, 'favored_team_score', 70,
          'underdog_team_id', p_team, 'underdog_team_seed', 16, 'underdog_team_score', 60,
          'winning_team_id', (select id from fx where name = 't1'),
          'pick', jsonb_build_object('picked_team_id', (select id from fx where name = 't1'), 'picked_team_seed', 1))
        end order by g), '[]'::jsonb)
      from generate_series(1, p_games) g));
$$;
grant execute on function pg_temp.payload(uuid, uuid, uuid, int, uuid) to anon, authenticated, service_role;

delete from stats.pending_brackets;

-- inserting brackets
select pg_temp.snap();
insert into fx values ('b_user', tests.create_bracket((select id from fx where name = 'user_a'), (select id from fx where name = 'y1')));
select ok(exists (select 1 from stats.pending_brackets where bracket_id = (select id from fx where name = 'b_user')),
  'a user bracket is queued');
select is(pg_temp.d('global'), 1::bigint, 'a user bracket marks the global jobs');
select is(pg_temp.d('user'), 0::bigint, 'a user bracket does not mark the per-user jobs');

delete from stats.pending_brackets;
select pg_temp.snap();
insert into fx values ('b_anon', tests.create_anon_bracket(gen_random_uuid(), (select id from fx where name = 'y1')));
select is((select count(*) from stats.pending_brackets), 0::bigint, 'an anonymous bracket is not queued');
select is(pg_temp.d('global'), 1::bigint, 'an anonymous bracket marks the global jobs');

-- inserting children of a claimed bracket
insert into fx values
  ('g1', tests.create_played_game((select id from fx where name = 'y1'), (select id from fx where name = 'r2'),
    (select id from fx where name = 't1'), 1, (select id from fx where name = 't2'), 16, (select id from fx where name = 't1'))),
  ('g2', tests.create_played_game((select id from fx where name = 'y1'), (select id from fx where name = 'r2'),
    (select id from fx where name = 't1'), 1, (select id from fx where name = 't2'), 16, (select id from fx where name = 't1'))),
  ('g3', tests.create_played_game((select id from fx where name = 'y1'), (select id from fx where name = 'r2'),
    (select id from fx where name = 't1'), 1, (select id from fx where name = 't2'), 16, (select id from fx where name = 't1')));
delete from stats.pending_brackets;
select pg_temp.snap();
select tests.create_pick((select id from fx where name = 'b_user'), (select id from fx where name = 'g1'),
  (select id from fx where name = 't1'), 1);
select is((select array_agg(bracket_id) from stats.pending_brackets), array[(select id from fx where name = 'b_user')],
  'a pick on a user bracket requeues it');
select is(pg_temp.d('global'), 1::bigint, 'a pick insert marks the global jobs');
select is(pg_temp.d('user'), 0::bigint, 'a pick insert does not mark the per-user jobs');

delete from stats.pending_brackets;
select tests.create_pick((select id from fx where name = 'b_anon'), (select id from fx where name = 'g2'),
  (select id from fx where name = 't1'), 1);
select is((select count(*) from stats.pending_brackets), 0::bigint, 'a pick on an anonymous bracket queues nothing');

-- a game tied to a user bracket requeues it too
delete from stats.pending_brackets;
insert into public.tournament_games (year_id, round_id, bracket_id)
values ((select id from fx where name = 'y1'), (select id from fx where name = 'r2'), (select id from fx where name = 'b_user'));
select is((select array_agg(bracket_id) from stats.pending_brackets), array[(select id from fx where name = 'b_user')],
  'a game on a user bracket requeues it');

-- a pick for an already queued bracket keeps one queue row (conflict path, no error)
select lives_ok($$select tests.create_pick((select id from fx where name = 'b_user'), (select id from fx where name = 'g3'), (select id from fx where name = 't1'), 1)$$,
  'a pick for an already queued bracket does not error');
select is((select count(*) from stats.pending_brackets where bracket_id = (select id from fx where name = 'b_user')), 1::bigint,
  'an already queued bracket stays queued exactly once');

-- persist_bracket (service role)
delete from stats.pending_brackets;
select pg_temp.snap();
select tests.authenticate_as_service_role();
insert into fx select 'p_user', public.persist_bracket(
  pg_temp.payload((select id from fx where name = 'user_b'), null, (select id from fx where name = 'rules1'), 67, (select id from fx where name = 't2')));
select tests.clear_authentication();
select is((select count(*) from stats.pending_brackets where bracket_id = (select id from fx where name = 'p_user')), 1::bigint,
  'persist_bracket as service_role queues the bracket');
select is((select count(*) from stats.pending_brackets), 1::bigint, 'only that bracket is queued');
select is(pg_temp.d('user'), 0::bigint, 'persist_bracket does not mark the per-user jobs');

delete from stats.pending_brackets;
select tests.authenticate_as_service_role();
select public.persist_bracket(
  pg_temp.payload(null, gen_random_uuid(), (select id from fx where name = 'rules1'), 67, (select id from fx where name = 't2')));
select tests.clear_authentication();
select is((select count(*) from stats.pending_brackets), 0::bigint, 'an anonymous persist_bracket queues nothing');

-- changes to the stats inputs
select pg_temp.snap();
update public.user_brackets set score = score + 1 where id = (select id from fx where name = 'b_user');
select is(pg_temp.d('user'), 1::bigint, 'a bracket update marks the per-user jobs');
select is(pg_temp.d('global'), 1::bigint, 'a bracket update marks the global jobs');
select is(pg_temp.marked_jobs(),
  array['global_conference_stats', 'global_team_stats', 'seed_matchup_stats', 'user_bracket_stats', 'user_total_stats'],
  'a bracket update marks every job');

select pg_temp.snap();
delete from public.user_picks where bracket_id = (select id from fx where name = 'p_user');
select is(pg_temp.d('user'), 1::bigint, 'a pick delete marks the per-user jobs');

select pg_temp.snap();
update public.tournament_games set winning_team_id = (select id from fx where name = 't2')
where id = (select id from fx where name = 'g3');
select is(pg_temp.d('user'), 1::bigint, 'a game update marks the per-user jobs');

select pg_temp.snap();
update public.teams set conference_id = (select id from fx where name = 'conf2')
where id = (select id from fx where name = 't2');
select is(pg_temp.d('user'), 1::bigint, 'a team update marks the per-user jobs');

select pg_temp.snap();
update public.rounds set round_name = round_name where id = (select id from fx where name = 'r1');
select is(pg_temp.d('user'), 1::bigint, 'a round update marks the per-user jobs');

insert into public.tournament_round_scoring (round_id, score) values ((select id from fx where name = 'r1'), 1);
select pg_temp.snap();
update public.tournament_round_scoring set score = score where round_id = (select id from fx where name = 'r1');
select is(pg_temp.d('global'), 1::bigint, 'a round scoring update marks the global jobs');
select is(pg_temp.d('user'), 0::bigint, 'a round scoring update does not mark the per-user jobs');
select is(pg_temp.marked_jobs(), array['global_conference_stats', 'global_team_stats', 'seed_matchup_stats'],
  'a round scoring update marks every global job');

select pg_temp.snap();
delete from auth.users where id = (select id from fx where name = 'user_a');
select ok(pg_temp.d('user') >= 1, 'deleting a user (cascade) marks the per-user jobs');
select ok(pg_temp.d('global') >= 1, 'deleting a user (cascade) marks the global jobs');

select pg_temp.snap();
update public.user_picks set picked_team_seed = picked_team_seed
where bracket_id = (select id from fx where name = 'b_anon');
select is(pg_temp.d('user'), 1::bigint, 'any pick update marks the per-user jobs, even on an anonymous bracket');

select * from finish();
rollback;
