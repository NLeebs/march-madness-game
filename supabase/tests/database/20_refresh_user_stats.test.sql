begin;
select plan(6);

select tests.clear_authentication();
delete from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats');

create temp table fx (name text primary key, id uuid);
insert into fx values
  ('y', tests.create_year(2091)),
  ('u', tests.create_user('urs-u@test.dev'));
insert into fx values ('rules', tests.create_scoring_rules((select id from fx where name = 'y')));
insert into fx values ('b', tests.create_bracket((select id from fx where name = 'u'), (select id from fx where name = 'y')));
create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where name = p $$;

-- One job refreshes both per-user tables
select is(stats.refresh_user_stats(), true, 'refresh_user_stats runs and returns true');
select is((select count(*) from public.user_bracket_stats where bracket_id = pg_temp.fx('b')), 1::bigint,
  'user_bracket_stats refreshed');
select is((select count(*) from public.user_total_stats where user_id = pg_temp.fx('u')), 1::bigint,
  'user_total_stats refreshed');
select is((select count(*) from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats')), 2::bigint,
  'both jobs are recorded');

-- either per-user job having a change means both tables are rebuilt, once
insert into stats.input_changes (job) values ('user_total_stats');
select is(stats.refresh_user_stats(), true, 'a change for one per-user job triggers a run');
select is(stats.refresh_user_stats(), false, 'and is consumed by it');

select * from finish();
rollback;
