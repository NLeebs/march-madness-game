begin;
select plan(87);

-- ---------------------------------------------------------------------------
-- set_conference_keys on an empty table (local and CI): sets nothing, no raise
-- ---------------------------------------------------------------------------
select is(public.set_conference_keys(), 0, 'set_conference_keys on an empty table returns 0');

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select has_table('public', 'programs', 'programs exists');
select col_type_is('public', 'programs', 'slug', 'text', 'programs.slug is text');
select col_type_is('public', 'programs', 'cbbd_team_id', 'integer', 'programs.cbbd_team_id is integer');
select col_type_is('public', 'teams', 'program_id', 'uuid', 'teams.program_id is uuid');
select has_column('public', 'teams', 'mascot', 'teams.mascot exists');
select has_column('public', 'teams', 'primary_color', 'teams.primary_color exists');
select has_column('public', 'teams', 'secondary_color', 'teams.secondary_color exists');
select col_type_is('public', 'conferences', 'key', 'text', 'conferences.key is text');
select col_type_is('public', 'conferences', 'cbbd_conference_id', 'integer', 'conferences.cbbd_conference_id is integer');

-- ---------------------------------------------------------------------------
-- Checks
-- ---------------------------------------------------------------------------
select throws_ok($$insert into public.programs (slug, name) values ('Bad Slug', 'Bad')$$, '23514', null,
  'a slug that is not lower-case dash-joined is rejected');

do $$ begin
  perform tests.create_year(2024);
  perform tests.create_year(2025);
  perform tests.create_conference('Fixture Conf', false);
end $$;

select throws_ok($$insert into public.teams (name, year_id, conference_id, primary_color)
  values ('Colour U', (select id from public.years where year = 2024),
          (select id from public.conferences where conference = 'Fixture Conf'), 'red')$$, '23514', null,
  'a colour that is not #rrggbb is rejected');
select lives_ok($$insert into public.teams (name, year_id, conference_id, primary_color, secondary_color)
  values ('Colour U', (select id from public.years where year = 2024),
          (select id from public.conferences where conference = 'Fixture Conf'), '#A1b2C3', '#000000')$$,
  'a mixed-case #rrggbb colour is accepted');
delete from public.teams where name = 'Colour U';
select throws_ok($$update public.conferences set key = 'ACC' where conference = 'Fixture Conf'$$, '23514', null,
  'a conference key that is not camelCase is rejected');

-- ---------------------------------------------------------------------------
-- link_team_programs
-- ---------------------------------------------------------------------------
do $$ begin
  perform tests.create_team(n, (select id from public.years where year = 2024),
                            (select id from public.conferences where conference = 'Fixture Conf'))
  from unnest(array['Duke', 'Grambling State', 'UIC', 'Central Connecticut State', 'Texas A&M-Commerce', 'St. John''s']) n;
  perform tests.create_team(n, (select id from public.years where year = 2025),
                            (select id from public.conferences where conference = 'Fixture Conf'))
  from unnest(array['Duke', 'Grambling', 'Illinois Chicago', 'Central Connecticut', 'East Texas A&M', 'St. John''s']) n;
end $$;

select is(public.link_team_programs(), 12, 'link_team_programs links every unlinked team');
select is((select count(*) from public.programs), 6::bigint, 'one program per school');
select results_eq(
  $$select p.name from public.teams t join public.programs p on p.id = t.program_id
    where t.name in ('Grambling State', 'Grambling', 'UIC', 'Illinois Chicago',
                     'Central Connecticut State', 'Central Connecticut', 'Texas A&M-Commerce', 'East Texas A&M')
    group by p.name order by p.name$$,
  $$values ('Central Connecticut'::text), ('East Texas A&M'), ('Grambling'), ('Illinois Chicago')$$,
  'renamed schools share one program named after the newest name');
select is((select count(distinct program_id) from public.teams where name in ('Grambling State', 'Grambling')), 1::bigint,
  'Grambling State and Grambling are one program');
select results_eq(
  $$select slug from public.programs order by slug$$,
  $$values ('central-connecticut'::text), ('duke'), ('east-texas-a-m'), ('grambling'), ('illinois-chicago'), ('st-john-s')$$,
  'slugs are lower-case and dash-joined');
select is((select count(*) from public.teams where program_id is null), 0::bigint, 'no team is left unlinked');

delete from stats.input_changes;
select is(public.link_team_programs(), 0, 'a second run links nothing');
select is((select count(*) from stats.input_changes), 0::bigint, 'a second run queues no stats rebuild');

-- A new season of an existing school joins its program, and the program takes the latest name.
do $$ begin
  perform tests.create_year(2026);
  perform tests.create_team('Grambling', (select id from public.years where year = 2026),
                            (select id from public.conferences where conference = 'Fixture Conf'));
end $$;
select is(public.link_team_programs(), 1, 'a new season''s team is linked');
select is((select count(*) from public.programs), 6::bigint, 'no new program for an existing school');
select is((select p.slug from public.teams t join public.programs p on p.id = t.program_id
           join public.years y on y.id = t.year_id where t.name = 'Grambling' and y.year = 2026),
  'grambling', 'the 2026 team joins the existing grambling program');
select throws_ok($$insert into public.teams (name, year_id, conference_id, program_id)
  values ('Grambling Two', (select id from public.years where year = 2026),
          (select id from public.conferences where conference = 'Fixture Conf'),
          (select id from public.programs where slug = 'grambling'))$$, '23505', null,
  'a program has at most one team a year');

select is(has_function_privilege('anon', 'public.link_team_programs()', 'execute'), false,
  'anon cannot execute link_team_programs');
select is(has_function_privilege('authenticated', 'public.link_team_programs()', 'execute'), false,
  'authenticated cannot execute link_team_programs');
select is(has_function_privilege('service_role', 'public.link_team_programs()', 'execute'), true,
  'service_role can execute link_team_programs');

-- ---------------------------------------------------------------------------
-- set_conference_keys
-- ---------------------------------------------------------------------------
select is(has_function_privilege(r, 'public.set_conference_keys()', 'execute'), false,
  r || ' cannot execute set_conference_keys')
from unnest(array['anon', 'authenticated', 'service_role']) r;

create temp table expected_keys (conference text, key text) on commit drop;
insert into expected_keys values
  ('ACC', 'acc'), ('America East', 'americaEast'), ('American Athletic', 'americanAthletic'), ('ASUN', 'asun'),
  ('Atlantic 10', 'atlantic10'), ('Big 12', 'big12'), ('Big East', 'bigEast'), ('Big Sky', 'bigSky'),
  ('Big South', 'bigSouth'), ('Big Ten', 'bigTen'), ('Big West', 'bigWest'), ('CAA', 'caa'), ('CUSA', 'cusa'),
  ('Horizon', 'horizon'), ('Ivy League', 'ivy'), ('MAAC', 'maac'), ('MAC', 'mac'), ('MEAC', 'meac'),
  ('Missouri Valley', 'missouriValley'), ('Mountain West', 'mountainWest'), ('NEC', 'nec'),
  ('Ohio Valley', 'ohioValley'), ('Pac 12', 'pac12'), ('Patriot', 'patriot'), ('SEC', 'sec'),
  ('Southern', 'southern'), ('Southland', 'southland'), ('Summit League', 'summit'), ('Sun Belt', 'sunBelt'),
  ('SWAC', 'swac'), ('WAC', 'wac'), ('WCC', 'wcc');

-- Only the 32 real conferences from here on.
delete from public.teams;
delete from public.conferences;
do $$ begin
  perform tests.create_conference(conference, false) from expected_keys;
end $$;

select is(public.set_conference_keys(), 32, 'set_conference_keys sets all 32 keys');
select results_eq(
  $$select conference::text, key from public.conferences order by conference$$,
  $$select conference, key from expected_keys order by conference$$,
  'every key matches the conference name map');
select is(public.set_conference_keys(), 0, 'a second run sets nothing');

update public.conferences set key = null;
update public.conferences set conference = 'Pac-12' where conference = 'Pac 12';
select throws_ok($$select public.set_conference_keys()$$, 'P0001', null,
  'a conference name missing from the table fails loudly');

-- ===========================================================================
-- Stat snapshots
-- ===========================================================================
select has_table('public', 'team_stat_snapshots', 'team_stat_snapshots exists');
select has_table('public', 'team_season_stats', 'team_season_stats exists');

do $$ begin
  perform tests.create_year(2030);
  perform tests.create_year(2031);
  perform tests.create_team(n, (select id from public.years where year = 2030),
                            (select id from public.conferences where conference = 'ACC'))
  from unnest(array['Snap A', 'Snap B']) n;
  perform tests.create_team(n, (select id from public.years where year = 2031),
                            (select id from public.conferences where conference = 'ACC'))
  from unnest(array['Snap C', 'Snap D']) n;
end $$;

-- A valid payload for every team of a year; tests change one thing at a time.
create function tests.stats_payload(p_year int, p_as_of text default '2030-03-15') returns jsonb
language sql security invoker as $$
  select jsonb_build_object(
    'year', p_year, 'source', 'teamrankings', 'as_of', p_as_of, 'checks', '{}'::jsonb,
    'teams', jsonb_agg(jsonb_build_object(
      'team_id', t.id, 'possessions', 69.1, 'rpi_rank', 178, 'schedule_strength_rank', 308,
      'three_point_pct', 0.341, 'two_point_pct', 0.512, 'free_throw_pct', 0.701,
      'two_point_attempt_pct', 0.623, 'offensive_rebound_pct', 0.288, 'draw_foul_pct', 0.201,
      'defensive_rebound_pct', 0.712, 'opp_three_point_pct', 0.336, 'opp_two_point_pct', 0.498,
      'cause_turnover_pct', 0.165, 'commit_foul_pct', 0.198) order by t.name))
  from public.teams t join public.years y on y.id = t.year_id where y.year = p_year
$$;
grant execute on function tests.stats_payload(int, text) to service_role;
create table tests.snapshot_ids (name text primary key, id uuid);
grant select, insert on tests.snapshot_ids to service_role;

-- Value checks (table constraints)
insert into public.team_stat_snapshots (year_id, source, as_of)
values ((select id from public.years where year = 2030), 'teamrankings', '2030-01-01');
create function tests.stats_row(p_col text, p_value numeric) returns void
language plpgsql security invoker as $$
begin
  execute format(
    'insert into public.team_season_stats (snapshot_id, team_id, possessions, rpi_rank, schedule_strength_rank,
       three_point_pct, two_point_pct, free_throw_pct, two_point_attempt_pct, offensive_rebound_pct, draw_foul_pct,
       defensive_rebound_pct, opp_three_point_pct, opp_two_point_pct, cause_turnover_pct, commit_foul_pct)
     select s.id, t.id, 69.1, 178, 308, 0.341, 0.512, 0.701, 0.623, 0.288, 0.201, 0.712, 0.336, 0.498, 0.165, 0.198
     from public.team_stat_snapshots s, public.teams t
     where s.as_of = ''2030-01-01'' and t.name = ''Snap A''');
  execute format('update public.team_season_stats set %I = %s where snapshot_id =
    (select id from public.team_stat_snapshots where as_of = ''2030-01-01'')', p_col, p_value);
end $$;
select throws_ok($$select tests.stats_row('three_point_pct', 0)$$, '23514', null, 'a percentage of 0 is rejected');
select throws_ok($$select tests.stats_row('three_point_pct', 1)$$, '23514', null, 'a percentage of 1 is rejected');
select throws_ok($$select tests.stats_row('three_point_pct', 45)$$, '22003', null, 'a percentage of 45 is rejected');
select throws_ok($$select tests.stats_row('rpi_rank', 0)$$, '23514', null, 'a rank of 0 is rejected');
select throws_ok($$select tests.stats_row('rpi_rank', 501)$$, '23514', null, 'a rank of 501 is rejected');
select throws_ok($$select tests.stats_row('possessions', 39.9)$$, '23514', null, 'possessions under 40 are rejected');
delete from public.team_stat_snapshots;

select is(has_function_privilege(r, f, 'execute'), r = 'service_role', r || ' execute on ' || f)
from unnest(array['anon', 'authenticated', 'service_role']) r,
     unnest(array['public.ingest_team_stat_snapshot(jsonb)', 'public.publish_team_stat_snapshot(uuid,boolean)']) f;

-- ---------------------------------------------------------------------------
-- ingest_team_stat_snapshot (as service_role, the only caller)
-- ---------------------------------------------------------------------------
select tests.authenticate_as_service_role();

insert into tests.snapshot_ids values ('a', public.ingest_team_stat_snapshot(tests.stats_payload(2030)));
select results_eq(
  $$select status, is_final, published_at is null from public.team_stat_snapshots
    where id = (select id from tests.snapshot_ids where name = 'a')$$,
  $$values ('draft'::text, false, true)$$, 'ingest creates a draft');
select is((select count(*) from public.team_season_stats where snapshot_id = (select id from tests.snapshot_ids where name = 'a')),
  2::bigint, 'ingest stores one row per team');

select throws_ok(format('select public.ingest_team_stat_snapshot(%L::jsonb)', p), '22023', null, d)
from (values
  (jsonb_set(tests.stats_payload(2030), '{year}', '1999'), 'an unknown year is rejected'),
  (tests.stats_payload(2030) - 'source', 'a missing source is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{source}', '"espn"'), 'an unknown source is rejected'),
  (tests.stats_payload(2030) - 'as_of', 'a missing as_of is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{as_of}', '"March 15"'), 'an invalid as_of is rejected'),
  (tests.stats_payload(2030) - 'teams', 'missing teams are rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams}', '[]'), 'empty teams are rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,1,team_id}', tests.stats_payload(2030) #> '{teams,0,team_id}'), 'a duplicate team is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,1,team_id}', tests.stats_payload(2031) #> '{teams,0,team_id}'), 'a team of another year is rejected'),
  (tests.stats_payload(2030) #- '{teams,0,draw_foul_pct}', 'a missing stat is rejected'),
  (tests.stats_payload(2030) || '{"yaer": 2030}', 'an unknown top-level key is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,0,three_pt_pct}', '0.3'), 'an unknown team key is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,0,possessions}', '"69.1"'), 'possessions sent as a string are rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,0,rpi_rank}', '"178"'), 'a rank sent as a string is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,0,rpi_rank}', '178.5'), 'a fractional rank is rejected'),
  (jsonb_set(tests.stats_payload(2030), '{teams,0,three_point_pct}', '0.3414'), 'a percentage with more than 3 decimals is rejected')
) v (p, d);
select throws_ok(format('select public.ingest_team_stat_snapshot(%L::jsonb)',
                        jsonb_set(tests.stats_payload(2030), '{teams,0,three_point_pct}', '45')),
  '22003', null, 'an out-of-range value is rejected');

insert into tests.snapshot_ids values ('a2', public.ingest_team_stat_snapshot(tests.stats_payload(2030)));
select is((select count(*) from public.team_stat_snapshots s join public.years y on y.id = s.year_id
            where y.year = 2030 and s.as_of = '2030-03-15' and s.status = 'draft'), 1::bigint,
  're-ingesting a day leaves one draft');
select is((select count(*) from public.team_stat_snapshots where id = (select id from tests.snapshot_ids where name = 'a')), 0::bigint,
  're-ingesting a day replaces the old draft');

-- ---------------------------------------------------------------------------
-- publish_team_stat_snapshot
-- ---------------------------------------------------------------------------
select lives_ok($$select public.publish_team_stat_snapshot((select id from tests.snapshot_ids where name = 'a2'))$$,
  'a complete draft publishes');
select results_eq(
  $$select status, is_final, published_at is not null from public.team_stat_snapshots
    where id = (select id from tests.snapshot_ids where name = 'a2')$$,
  $$values ('published'::text, false, true)$$, 'a published snapshot has published_at');
select throws_ok($$select public.publish_team_stat_snapshot((select id from tests.snapshot_ids where name = 'a2'))$$,
  '22023', null, 'a published snapshot cannot be published again');
select throws_ok($$select public.publish_team_stat_snapshot(gen_random_uuid())$$, '22023', null,
  'an unknown snapshot is rejected');

insert into tests.snapshot_ids values ('c', public.ingest_team_stat_snapshot(tests.stats_payload(2031) #- '{teams,1}'));
select throws_ok($$select public.publish_team_stat_snapshot((select id from tests.snapshot_ids where name = 'c'))$$,
  '22023', null, 'a snapshot missing a team of its year cannot be published');

insert into tests.snapshot_ids values ('f1', public.ingest_team_stat_snapshot(tests.stats_payload(2030, '2030-03-16')));
insert into tests.snapshot_ids values ('f2', public.ingest_team_stat_snapshot(tests.stats_payload(2030, '2030-03-17')));
select lives_ok($$select public.publish_team_stat_snapshot((select id from tests.snapshot_ids where name = 'f1'), true)$$,
  'a final snapshot publishes');
select throws_ok($$select public.publish_team_stat_snapshot((select id from tests.snapshot_ids where name = 'f2'), true)$$,
  '22023', null, 'a year has at most one final snapshot');

-- Re-ingesting a published day makes a new draft and leaves the published one alone.
insert into tests.snapshot_ids values ('a3', public.ingest_team_stat_snapshot(tests.stats_payload(2030)));
select results_eq(
  $$select s.status, count(*) from public.team_stat_snapshots s join public.years y on y.id = s.year_id
    where y.year = 2030 and s.as_of = '2030-03-15' group by s.status order by s.status$$,
  $$values ('draft'::text, 1::bigint), ('published', 1::bigint)$$,
  're-ingesting a published day adds a draft beside it');
select is((select count(*) from public.team_season_stats where snapshot_id = (select id from tests.snapshot_ids where name = 'a2')),
  2::bigint, 'the published snapshot keeps its rows');

-- ---------------------------------------------------------------------------
-- Client access: published only, no writes
-- ---------------------------------------------------------------------------
select tests.clear_authentication();
create table tests.visible_counts (role text, snapshots bigint, drafts bigint, rows bigint);
grant insert on tests.visible_counts to anon, authenticated;
insert into tests.snapshot_ids values ('user', tests.create_user('stats29@example.com'));
grant select on tests.snapshot_ids to authenticated;

select tests.authenticate_as_anon();
insert into tests.visible_counts select 'anon',
  (select count(*) from public.team_stat_snapshots),
  (select count(*) from public.team_stat_snapshots where status = 'draft'),
  (select count(*) from public.team_season_stats);
select throws_ok($$insert into public.programs (slug, name) values ('x', 'x')$$, '42501', null, 'anon cannot insert programs');
select throws_ok($$insert into public.team_stat_snapshots (year_id, source, as_of)
  values (gen_random_uuid(), 'cbbd', '2030-01-01')$$, '42501', null, 'anon cannot insert snapshots');
select throws_ok($$delete from public.team_season_stats$$, '42501', null, 'anon cannot delete stats rows');

select tests.clear_authentication();
select tests.authenticate_as((select id from tests.snapshot_ids where name = 'user'));
insert into tests.visible_counts select 'authenticated',
  (select count(*) from public.team_stat_snapshots),
  (select count(*) from public.team_stat_snapshots where status = 'draft'),
  (select count(*) from public.team_season_stats);
select throws_ok($$update public.programs set name = 'x'$$, '42501', null, 'authenticated cannot update programs');
select throws_ok($$update public.team_stat_snapshots set status = 'published'$$, '42501', null,
  'authenticated cannot update snapshots');
select throws_ok($$insert into public.team_season_stats (snapshot_id, team_id) values (gen_random_uuid(), gen_random_uuid())$$,
  '42501', null, 'authenticated cannot insert stats rows');

select tests.clear_authentication();
-- Published: a2 (2 rows) and f1 (2 rows).
select results_eq($$select role, snapshots, drafts, rows from tests.visible_counts order by role$$,
  $$values ('anon'::text, 2::bigint, 0::bigint, 4::bigint), ('authenticated', 2::bigint, 0::bigint, 4::bigint)$$,
  'clients see published snapshots and their rows, never drafts');

select * from finish();
rollback;
