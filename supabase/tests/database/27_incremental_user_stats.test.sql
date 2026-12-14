begin;
select plan(43);

select tests.clear_authentication();

select has_function('stats', 'refresh_user_stats', '{}'::name[], 'refresh_user_stats() exists');
select function_returns('stats', 'refresh_user_stats', '{}'::name[], 'boolean', 'refresh_user_stats returns boolean');
select has_function('stats', 'compute_user_bracket_stats', array['uuid[]'], 'compute_user_bracket_stats(uuid[]) exists');
select has_function('stats', 'compute_user_total_stats', array['uuid[]', 'uuid[]'], 'compute_user_total_stats(uuid[], uuid[]) exists');
select has_function('stats', 'rank_user_total_stats', array['uuid[]'], 'rank_user_total_stats(uuid[]) exists');
select hasnt_function('stats', 'inputs_fingerprint', 'inputs_fingerprint is gone');
select hasnt_function('stats', 'refresh_user_bracket_stats', array['jsonb'], 'refresh_user_bracket_stats(jsonb) is gone');
select hasnt_function('stats', 'refresh_user_total_stats', array['jsonb'], 'refresh_user_total_stats(jsonb) is gone');

create temp table fx (name text primary key, id uuid);
insert into fx values
  ('y1', tests.create_year(2081)),
  ('y2', tests.create_year(2082)),
  ('ua', tests.create_user('ius-a@test.dev')),
  ('ub', tests.create_user('ius-b@test.dev')),
  ('uc', tests.create_user('ius-c@test.dev')),
  ('c1', tests.create_conference('ius-conf-1', true)),
  ('c2', tests.create_conference('ius-conf-2', false)),
  ('r1', tests.create_round('1')),
  ('r2', tests.create_round('2')),
  ('rf', tests.create_round('finals'));
insert into fx values
  ('rules1', tests.create_scoring_rules((select id from fx where name = 'y1'))),
  ('rules2', tests.create_scoring_rules((select id from fx where name = 'y2')));

create function pg_temp.fx(p text) returns uuid language sql as $$ select id from fx where name = p $$;

insert into fx values
  ('ta', tests.create_team('IUS-A', pg_temp.fx('y1'), pg_temp.fx('c1'))),
  ('tb', tests.create_team('IUS-B', pg_temp.fx('y1'), pg_temp.fx('c1'))),
  ('tc', tests.create_team('IUS-C', pg_temp.fx('y1'), pg_temp.fx('c1'))),
  ('td', tests.create_team('IUS-D', pg_temp.fx('y2'), pg_temp.fx('c2'))),
  ('te', tests.create_team('IUS-E', pg_temp.fx('y2'), pg_temp.fx('c2')));

insert into fx values
  -- first-round upset: 16 seed beats the 1 seed
  ('g1', tests.create_played_game(pg_temp.fx('y1'), pg_temp.fx('r1'), pg_temp.fx('ta'), 1, pg_temp.fx('tb'), 16, pg_temp.fx('tb'))),
  ('g2', tests.create_played_game(pg_temp.fx('y1'), pg_temp.fx('r2'), pg_temp.fx('ta'), 1, pg_temp.fx('tc'), 8, pg_temp.fx('ta'))),
  ('gf', tests.create_played_game(pg_temp.fx('y1'), pg_temp.fx('rf'), pg_temp.fx('ta'), 1, pg_temp.fx('tc'), 8, pg_temp.fx('ta'))),
  ('g4', tests.create_played_game(pg_temp.fx('y2'), pg_temp.fx('r1'), pg_temp.fx('td'), 2, pg_temp.fx('te'), 15, pg_temp.fx('td')));

-- A/Y1: 6 brackets (average rank applies), scores 100..600, newest last
insert into fx
  select 'a' || n,
         tests.create_bracket_with_score(pg_temp.fx('ua'), pg_temp.fx('y1'), 100 * n,
           '2026-01-01'::timestamptz + n * interval '1 hour')
  from generate_series(1, 6) n;
insert into fx values
  ('b1', tests.create_bracket_with_score(pg_temp.fx('ub'), pg_temp.fx('y1'), 700, '2026-01-01 01:00')),
  ('b2', tests.create_bracket_with_score(pg_temp.fx('ub'), pg_temp.fx('y1'), 650, '2026-01-01 02:00')),
  ('b3', tests.create_bracket_with_score(pg_temp.fx('ub'), pg_temp.fx('y2'), 500, '2026-01-01 01:00')),
  ('c1b', tests.create_bracket_with_score(pg_temp.fx('uc'), pg_temp.fx('y2'), 400, '2026-01-01 02:00'));

do $$ begin
  perform tests.create_pick(pg_temp.fx('a6'), pg_temp.fx('g1'), pg_temp.fx('tb'), 16);
  perform tests.create_pick(pg_temp.fx('a6'), pg_temp.fx('g2'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('a6'), pg_temp.fx('gf'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('a5'), pg_temp.fx('gf'), pg_temp.fx('tc'), 8);
  perform tests.create_pick(pg_temp.fx('b1'), pg_temp.fx('g1'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('b1'), pg_temp.fx('gf'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('c1b'), pg_temp.fx('g4'), pg_temp.fx('td'), 2);
end $$;

-- Both stats tables for the fixture users, without ids and timestamps
create function pg_temp.snap() returns jsonb language sql as $$
  select jsonb_build_object(
    'user_bracket_stats', (
      select jsonb_agg(to_jsonb(s) - '{id,created_at,updated_at}'::text[] order by s.bracket_id)
      from public.user_bracket_stats s
      where s.user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'))),
    'user_total_stats', (
      select jsonb_agg(to_jsonb(s) - '{id,created_at,updated_at}'::text[] order by s.user_id, s.year_id)
      from public.user_total_stats s
      where s.user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'))));
$$;

-- updated_at is set to now() by a BEFORE UPDATE trigger, and now() is fixed for
-- the whole test transaction. Backdate the fixture rows (triggers off) so a
-- rewrite shows up as a changed updated_at.
create function pg_temp.backdate() returns void language plpgsql as $$
begin
  alter table public.user_bracket_stats disable trigger user_bracket_stats_updated_at;
  alter table public.user_total_stats disable trigger user_total_stats_updated_at;
  update public.user_bracket_stats set updated_at = '2000-01-01'
    where user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'));
  update public.user_total_stats set updated_at = '2000-01-01'
    where user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'));
  alter table public.user_bracket_stats enable trigger user_bracket_stats_updated_at;
  alter table public.user_total_stats enable trigger user_total_stats_updated_at;
end $$;

create function pg_temp.rewritten(p_year text default null) returns bigint language sql as $$
  select (select count(*) from public.user_bracket_stats
          where user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'))
            and (p_year is null or year_id = pg_temp.fx(p_year))
            and updated_at <> '2000-01-01')
       + (select count(*) from public.user_total_stats
          where user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'))
            and (p_year is null or year_id = pg_temp.fx(p_year))
            and updated_at <> '2000-01-01');
$$;

create function pg_temp.high_rank(p_user text, p_year text) returns numeric language sql as $$
  select high_score_rank from public.user_total_stats
  where user_id = pg_temp.fx(p_user) and year_id = pg_temp.fx(p_year);
$$;

create function pg_temp.queued(p_bracket text) returns boolean language sql as $$
  select exists (select 1 from stats.pending_brackets where bracket_id = pg_temp.fx(p_bracket));
$$;

-- Setup: a full rebuild, then nothing to do
delete from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats');
select is(stats.refresh_user_stats(), true, 'first run with no log rows rebuilds');
select is((select count(*) from public.user_total_stats
           where user_id in (pg_temp.fx('ua'), pg_temp.fx('ub'), pg_temp.fx('uc'))), 4::bigint,
  'one total row per fixture user and year');
select pg_temp.backdate();
select is(stats.refresh_user_stats(), false, 'nothing queued returns false');
select is(pg_temp.rewritten(), 0::bigint, 'nothing queued rewrites no stats row');

-- incremental equals full: three brackets in one run, across two years and
-- three (user, year) pairs, one of them (C, year 1) brand new
create temp table before_ranks as select pg_temp.high_rank('ub', 'y1') as b_y1;
insert into fx values
  ('a7', tests.create_bracket_with_score(pg_temp.fx('ua'), pg_temp.fx('y1'), 800, '2026-01-01 07:00')),
  ('b4', tests.create_bracket_with_score(pg_temp.fx('ub'), pg_temp.fx('y2'), 550, '2026-01-01 03:00')),
  ('c2b', tests.create_bracket_with_score(pg_temp.fx('uc'), pg_temp.fx('y1'), 300, '2026-01-01 03:00'));
do $$ begin
  perform tests.create_pick(pg_temp.fx('a7'), pg_temp.fx('g1'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('a7'), pg_temp.fx('g2'), pg_temp.fx('ta'), 1);
  perform tests.create_pick(pg_temp.fx('a7'), pg_temp.fx('gf'), pg_temp.fx('tc'), 8);
  perform tests.create_pick(pg_temp.fx('b4'), pg_temp.fx('g4'), pg_temp.fx('te'), 15);
  perform tests.create_pick(pg_temp.fx('c2b'), pg_temp.fx('g2'), pg_temp.fx('tc'), 8);
end $$;
select ok(pg_temp.queued('a7') and pg_temp.queued('b4') and pg_temp.queued('c2b'), 'the new brackets are queued');
select is(stats.refresh_user_stats(), true, 'queued brackets are computed');
select is_empty($$select 1 from stats.pending_brackets$$, 'the queue is empty after the run');
select is((select count(*) from public.user_bracket_stats
           where bracket_id in (pg_temp.fx('a7'), pg_temp.fx('b4'), pg_temp.fx('c2b'))), 3::bigint,
  'each new bracket has a stats row');
select is((select total_brackets from public.user_total_stats
           where user_id = pg_temp.fx('uc') and year_id = pg_temp.fx('y1')), 1::numeric,
  'the new (user, year) pair gets a total row');

-- re-rank, both years in one run
select is((select b_y1 from before_ranks), 1::numeric, 'B led year 1 before the new bracket');
select is(pg_temp.high_rank('ub', 'y1'), 2::numeric, 'B''s year 1 high score rank changed');
select is(pg_temp.high_rank('ua', 'y1'), 1::numeric, 'A now leads year 1');
select is(pg_temp.high_rank('uc', 'y1'), 3::numeric, 'the new pair is ranked in year 1');
select is(pg_temp.high_rank('ub', 'y2'), 1::numeric, 'B still leads year 2');

create temp table captured as select pg_temp.snap() as s;
delete from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats');
select is(stats.refresh_user_stats(), true, 'forced full rebuild runs');
select is(pg_temp.snap(), (select s from captured), 'incremental equals full');

-- an incremental run leaves the other years alone
select pg_temp.backdate();
insert into fx values
  ('a8', tests.create_bracket_with_score(pg_temp.fx('ua'), pg_temp.fx('y1'), 50, '2026-01-01 08:00'));
select is(stats.refresh_user_stats(), true, 'a year 1 bracket is computed');
select ok(pg_temp.rewritten('y1') > 0, 'year 1 rows are rewritten');
select is(pg_temp.rewritten('y2'), 0::bigint, 'year 2 rows untouched by the incremental run');

-- anonymous save writes nothing
insert into fx values ('anon', tests.create_anon_bracket(gen_random_uuid(), pg_temp.fx('y1')));
select tests.create_pick(pg_temp.fx('anon'), pg_temp.fx('g1'), pg_temp.fx('ta'), 1);
select is(stats.refresh_user_stats(), false, 'anonymous save writes nothing');

-- queue rows inserted after the claim survive until the next run
insert into stats.pending_brackets (bracket_id) values (pg_temp.fx('a1'));
select ok(pg_temp.queued('a1'), 'a bracket queued after a run stays queued');
select is(stats.refresh_user_stats(), true, 'the next run consumes it');
select ok(not pg_temp.queued('a1'), 'and removes it from the queue');

-- a refresh that errors keeps the queue: incremental path (claim, then roll back)
insert into stats.pending_brackets (bracket_id) values (pg_temp.fx('a3'));
create temp table log_before_inc as
  select job, fingerprint, refreshed_at from stats.refresh_log
  where job in ('user_bracket_stats', 'user_total_stats');
do $$ begin
  begin
    perform stats.refresh_user_stats();
    raise exception 'boom';
  exception when others then
    null;
  end;
end $$;
select ok(pg_temp.queued('a3'), 'a failed incremental refresh leaves the claimed bracket queued');
select results_eq(
  $q$select job, fingerprint, refreshed_at from stats.refresh_log
     where job in ('user_bracket_stats', 'user_total_stats') order by job$q$,
  $q$select job, fingerprint, refreshed_at from log_before_inc order by job$q$,
  'a failed incremental refresh records nothing');

-- and the full path
insert into stats.pending_brackets (bracket_id) values (pg_temp.fx('a2'));
update stats.input_versions set version = version + 1 where source = 'user_full';
create temp table log_before as
  select job, fingerprint, refreshed_at from stats.refresh_log
  where job in ('user_bracket_stats', 'user_total_stats');
do $$ begin
  begin
    perform stats.refresh_user_stats();
    raise exception 'boom';
  exception when others then
    null;
  end;
end $$;
select ok(pg_temp.queued('a2'), 'a failed refresh leaves the queue intact');
select results_eq(
  $q$select job, fingerprint, refreshed_at from stats.refresh_log
     where job in ('user_bracket_stats', 'user_total_stats') order by job$q$,
  $q$select job, fingerprint, refreshed_at from log_before order by job$q$,
  'a failed refresh records nothing');

-- deleting a user re-ranks the year on the next run
select is(pg_temp.high_rank('uc', 'y2'), 2::numeric, 'C trails B in year 2');
delete from auth.users where id = pg_temp.fx('ub');
select is(stats.refresh_user_stats(), true, 'run after a user is deleted');
select is((select count(*) from public.user_total_stats where user_id = pg_temp.fx('ub')), 0::bigint,
  'the deleted user has no total rows');
select is(pg_temp.high_rank('uc', 'y2'), 1::numeric, 'C now leads year 2');
delete from captured;
insert into captured select pg_temp.snap();
delete from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats');
select stats.refresh_user_stats();
select is(pg_temp.snap(), (select s from captured), 'ranks after the user delete match a fresh rebuild');

-- team conference change updates top_picked_conference_id
-- A picked team A four times, B once and C twice: moving A to conf 2 makes it the top conference.
update public.teams set conference_id = pg_temp.fx('c2') where id = pg_temp.fx('ta');
select stats.refresh_user_stats();
select is((select top_picked_conference_id from public.user_total_stats
           where user_id = pg_temp.fx('ua') and year_id = pg_temp.fx('y1')),
  pg_temp.fx('c2'), 'team conference change updates top_picked_conference_id');

-- delete from stats.refresh_log forces a full rebuild
delete from public.user_bracket_stats where bracket_id = pg_temp.fx('a1');
delete from stats.refresh_log where job in ('user_bracket_stats', 'user_total_stats');
select stats.refresh_user_stats();
select is((select count(*) from public.user_bracket_stats where bracket_id = pg_temp.fx('a1')), 1::bigint,
  'delete from stats.refresh_log forces a full rebuild');

-- a missing user_full counter fails loudly
delete from stats.input_versions where source = 'user_full';
select throws_ok('select stats.refresh_user_stats()', 'P0001',
  'stats.input_versions has no user_full row', 'a missing user_full row raises a clear error');

select * from finish();
rollback;
