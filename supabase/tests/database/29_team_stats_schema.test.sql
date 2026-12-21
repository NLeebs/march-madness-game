begin;
select plan(36);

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

select * from finish();
rollback;
