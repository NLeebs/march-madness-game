-- Writers of the stats inputs must never wait for each other because of change
-- tracking, and a job must not lose a change that commits while it runs. Both
-- need a second session, opened with dblink (password of the local test DB).
-- The other session only runs statements that match no rows, so all it can
-- leave behind is change rows, which at most cause one extra rebuild.
begin;
select plan(6);

select tests.clear_authentication();
create extension if not exists dblink with schema extensions;

select extensions.dblink_connect('other', format(
  'host=%s port=%s dbname=%s user=postgres password=postgres',
  host(inet_server_addr()), inet_server_port(), current_database()));

create temp table fx (name text primary key, id uuid);
insert into fx values
  ('u', tests.create_user('conc-u@test.dev')),
  ('y', tests.create_year(2079));
insert into fx values ('rules', tests.create_scoring_rules((select id from fx where name = 'y')));
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where name = p $$;

-- a blocked statement fails fast instead of hanging the suite
set local lock_timeout = '2s';

-- The other session leaves a reference-data edit open
select extensions.dblink_exec('other', 'begin');
select extensions.dblink_exec('other', 'update public.rounds set round_name = round_name where false');

select lives_ok(
  $$select tests.create_bracket(pg_temp.fx('u'), pg_temp.fx('y'))$$,
  'a bracket save does not wait for an open edit of rounds');
select lives_ok(
  $$update public.teams set name = name where false$$,
  'an edit of teams does not wait for an open edit of rounds');

-- A job that runs while that edit is open must leave its change for the next run
select stats.refresh_global_team_stats();
select stats.refresh_user_stats();
select is(stats.refresh_global_team_stats(), false, 'the uncommitted edit is not visible to the global job');
select is(stats.refresh_user_stats(), false, 'nor to the per-user job');
select extensions.dblink_exec('other', 'commit');
select is(stats.refresh_global_team_stats(), true, 'the global job rebuilds once the edit commits');
select is(stats.refresh_user_stats(), true, 'the per-user job rebuilds once the edit commits');

select extensions.dblink_disconnect('other');
select * from finish();
rollback;
