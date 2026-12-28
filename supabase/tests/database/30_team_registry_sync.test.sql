begin;
select plan(65);

-- ---------------------------------------------------------------------------
-- program_slug
-- ---------------------------------------------------------------------------
select is(public.program_slug('Texas A&M-Corpus Christi'), 'texas-a-m-corpus-christi',
  'a slug is lower-case and dash-joined');
select is(public.program_slug('San José State'), 'san-jos-state', 'an accented letter drops out of the slug');

select is(has_function_privilege(r, f, 'execute'), r = 'service_role', r || ' execute on ' || f)
from unnest(array['anon', 'authenticated', 'service_role']) r,
     unnest(array['public.sync_season_teams(jsonb)', 'public.program_slug(text)']) f;

-- ---------------------------------------------------------------------------
-- Fixtures: open year 2040, frozen year 2041
-- ---------------------------------------------------------------------------
create temp table fx (name text primary key, id uuid);
grant all on fx to service_role;
insert into fx values
  ('open', tests.create_year(2040)),
  ('frozen', tests.create_year(2041)),
  ('conf', tests.create_conference('Sync Conf', false)),
  ('conf2', tests.create_conference('Sync Conf 2', false));
with p as (
  insert into public.programs (slug, name) values
    ('sync-old', 'Sync Old'), ('sync-other', 'Sync Other'), ('sync-frozen', 'Sync Frozen')
  returning slug, id
)
insert into fx select slug, id from p;
insert into public.teams (name, year_id, conference_id, program_id)
values ('Sync Frozen', (select id from fx where name = 'frozen'), (select id from fx where name = 'conf'),
        (select id from fx where name = 'sync-frozen'));

create function pg_temp.id(p_name text) returns uuid language sql as $$
  select id from fx where name = p_name;
$$;
-- a payload that writes nothing, plus the given keys
create function pg_temp.payload(p_year int, p_keys jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('year', p_year, 'conference_links', '[]'::jsonb, 'program_links', '[]'::jsonb,
    'new_programs', '[]'::jsonb, 'program_names', '[]'::jsonb, 'teams', '[]'::jsonb) || p_keys;
$$;
-- a team of the program 'sync-old', plus the given keys
create function pg_temp.team(p_keys jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('program_id', pg_temp.id('sync-old'), 'name', 'Sync Old', 'mascot', 'Owls',
    'primary_color', '#111111', 'secondary_color', '#222222', 'conference_id', pg_temp.id('conf'),
    'team_logo', 'old.png') || p_keys;
$$;
-- links a conference and a program, creates a program, and adds a team for each program
create function pg_temp.full_payload() returns jsonb language sql as $$
  select pg_temp.payload(2040, jsonb_build_object(
    'conference_links', jsonb_build_array(
      jsonb_build_object('conference_id', pg_temp.id('conf'), 'cbbd_conference_id', 9001)),
    'program_links', jsonb_build_array(
      jsonb_build_object('program_id', pg_temp.id('sync-old'), 'cbbd_team_id', 9101)),
    'new_programs', jsonb_build_array(jsonb_build_object('name', 'Sync New & Co.', 'cbbd_team_id', 9102)),
    'teams', jsonb_build_array(
      pg_temp.team(),
      (pg_temp.team() - 'program_id')
        || '{"cbbd_team_id": 9102, "name": "Sync New & Co.", "mascot": null, "team_logo": null}')));
$$;
create function pg_temp.counts(p_conferences int, p_linked int, p_created int, p_renamed int, p_inserted int, p_updated int)
returns jsonb language sql as $$
  select jsonb_build_object('conferences_linked', p_conferences, 'programs_linked', p_linked,
    'programs_created', p_created, 'programs_renamed', p_renamed,
    'teams_inserted', p_inserted, 'teams_updated', p_updated);
$$;

-- ---------------------------------------------------------------------------
-- Strictness (as service_role, the only caller)
-- ---------------------------------------------------------------------------
select tests.authenticate_as_service_role();

select throws_ok(format('select public.sync_season_teams(%L::jsonb)', p), '22023', null, d)
from (values
  ('[]'::jsonb, 'a payload that is not an object is rejected'),
  (pg_temp.payload(2040, '{"yaer": 2040}'), 'an unknown top-level key is rejected'),
  (pg_temp.payload(2040) - 'teams', 'missing teams are rejected'),
  (pg_temp.payload(2040, '{"program_links": {}}'), 'a list that is not an array is rejected'),
  (pg_temp.payload(2040, '{"teams": [1]}'), 'a list entry that is not an object is rejected'),
  (pg_temp.payload(2040, '{"year": "2040"}'), 'a year that is not a number is rejected'),
  (pg_temp.payload(2040, '{"new_programs": [{"name": "X", "slug": "x", "cbbd_team_id": 1}]}'),
    'an unknown entry key is rejected'),
  (pg_temp.payload(2040, '{"new_programs": [{"name": "X", "cbbd_team_id": 1.5}]}'),
    'a fractional CBBD id is rejected'),
  (pg_temp.payload(2040, '{"new_programs": [{"name": " ", "cbbd_team_id": 1}]}'), 'a blank name is rejected'),
  (pg_temp.payload(2040, '{"program_names": [{"program_id": "00000000-0000-0000-0000-000000000000", "name": "X"}]}'),
    'an unknown program is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team('{"cbbd_team_id": 9101}')))),
    'a team with both program_id and cbbd_team_id is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team() - 'program_id'))),
    'a team with neither program_id nor cbbd_team_id is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team('{"conference_id": "acc"}')))),
    'a conference_id that is not a uuid is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team() - 'mascot'))),
    'a team without a mascot key is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team('{"mascot": 1}')))),
    'a mascot that is not text or null is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(
    (pg_temp.team() - 'program_id') || '{"cbbd_team_id": 9999}'))), 'a cbbd_team_id of no program is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(pg_temp.team(), pg_temp.team()))),
    'a program with two teams is rejected'),
  (pg_temp.payload(2040, jsonb_build_object('program_links', jsonb_build_array(
    jsonb_build_object('program_id', pg_temp.id('sync-old'), 'cbbd_team_id', 1),
    jsonb_build_object('program_id', pg_temp.id('sync-old'), 'cbbd_team_id', 2)))),
    'a program linked twice in one payload is rejected')
) v (p, d);
select throws_ok($$select public.sync_season_teams(pg_temp.payload(1999))$$, 'P0002', 'no years row for 1999',
  'a year with no years row is rejected');

-- ---------------------------------------------------------------------------
-- Atomicity
-- ---------------------------------------------------------------------------
select throws_ok($$select public.sync_season_teams(jsonb_set(pg_temp.full_payload(), '{teams,1,conference_id}',
  '"00000000-0000-0000-0000-000000000000"'))$$, '22023', null, 'a team in an unknown conference is rejected');
-- This one fails in the teams statement itself, after the links are written.
select throws_ok($$select public.sync_season_teams(jsonb_set(pg_temp.full_payload(), '{teams,1,primary_color}', '"red"'))$$,
  '23514', null, 'a colour that is not #rrggbb is rejected');
select is((select cbbd_conference_id from public.conferences where id = pg_temp.id('conf')), null,
  'a rejected payload leaves the conference unlinked');
select is((select count(*) from public.programs where cbbd_team_id is not null), 0::bigint,
  'a rejected payload links and creates no program');

-- ---------------------------------------------------------------------------
-- Open year
-- ---------------------------------------------------------------------------
select tests.clear_authentication();
delete from stats.input_changes;
select tests.authenticate_as_service_role();
select is(public.sync_season_teams(pg_temp.full_payload()), pg_temp.counts(1, 1, 1, 0, 2, 0),
  'an open year links, creates and inserts');
select is((select cbbd_conference_id from public.conferences where id = pg_temp.id('conf')), 9001,
  'the conference is linked');
select results_eq(
  $$select slug, name, cbbd_team_id from public.programs where cbbd_team_id is not null order by cbbd_team_id$$,
  $$values ('sync-old'::text, 'Sync Old'::text, 9101), ('sync-new-co', 'Sync New & Co.', 9102)$$,
  'the program is linked and the new one gets its slug from its name');
select results_eq(
  $$select p.slug, t.name::text, t.mascot, t.primary_color, t.secondary_color, t.conference_id, t.team_logo
    from public.teams t join public.programs p on p.id = t.program_id
    where t.year_id = pg_temp.id('open') order by p.slug$$,
  $$values ('sync-new-co'::text, 'Sync New & Co.'::text, null::text, '#111111'::text, '#222222'::text,
            pg_temp.id('conf'), null::text),
           ('sync-old', 'Sync Old', 'Owls', '#111111', '#222222', pg_temp.id('conf'), 'old.png')$$,
  'both teams are stored with their details');
select tests.clear_authentication();
select isnt((select count(*) from stats.input_changes), 0::bigint, 'inserting teams queues a stats rebuild');

delete from stats.input_changes;
select tests.authenticate_as_service_role();
select is(public.sync_season_teams(pg_temp.full_payload()), pg_temp.counts(0, 0, 0, 0, 0, 0),
  're-running the same payload changes nothing');
-- One team, every nullable column null: nulls keep what is there, so nothing changes.
select is(public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(
    pg_temp.team('{"mascot": null, "primary_color": null, "secondary_color": null, "team_logo": null}'))))),
  pg_temp.counts(0, 0, 0, 0, 0, 0), 'a payload of nulls changes nothing');
select tests.clear_authentication();
select is((select count(*) from stats.input_changes), 0::bigint, 'runs that change nothing queue no stats rebuild');
select tests.authenticate_as_service_role();

select is(public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(
    pg_temp.team('{"mascot": null, "primary_color": "#333333", "secondary_color": null, "team_logo": null}'))))),
  pg_temp.counts(0, 0, 0, 0, 0, 1), 'a changed colour updates one team');
select results_eq(
  $$select mascot, primary_color, secondary_color, team_logo from public.teams
    where year_id = pg_temp.id('open') and program_id = pg_temp.id('sync-old')$$,
  $$values ('Owls'::text, '#333333'::text, '#222222'::text, 'old.png'::text)$$,
  'the colour is replaced and nulls keep the old mascot, colour and logo');
select is(public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('teams', jsonb_build_array(
    pg_temp.team('{"mascot": "Hawks", "primary_color": null, "secondary_color": "#444444", "team_logo": "new.png"}'))))),
  pg_temp.counts(0, 0, 0, 0, 0, 1), 'a changed mascot, second colour and logo update one team');
select results_eq(
  $$select mascot, primary_color, secondary_color, team_logo from public.teams
    where year_id = pg_temp.id('open') and program_id = pg_temp.id('sync-old')$$,
  $$values ('Hawks'::text, '#333333'::text, '#444444'::text, 'new.png'::text)$$,
  'a null keeps the old primary colour');
select is((select count(*) from public.teams where year_id = pg_temp.id('open')), 2::bigint,
  'a team absent from the payload is kept');
select is(public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object(
    'program_names', jsonb_build_array(jsonb_build_object('program_id', pg_temp.id('sync-old'), 'name', 'Sync Renamed')),
    'teams', jsonb_build_array(pg_temp.team(jsonb_build_object('name', 'Sync Renamed', 'conference_id', pg_temp.id('conf2'))))))),
  pg_temp.counts(0, 0, 0, 1, 0, 1), 'a rename and a conference move are counted');
select results_eq(
  $$select p.slug, p.name, t.name::text, t.conference_id from public.programs p
    join public.teams t on t.program_id = p.id
    where p.id = pg_temp.id('sync-old') and t.year_id = pg_temp.id('open')$$,
  $$values ('sync-old'::text, 'Sync Renamed'::text, 'Sync Renamed'::text, pg_temp.id('conf2'))$$,
  'a rename keeps the slug, and the team moves conference');

-- ---------------------------------------------------------------------------
-- Existing links and programs are never overwritten
-- ---------------------------------------------------------------------------
select throws_ok($$select public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('conference_links',
  jsonb_build_array(jsonb_build_object('conference_id', pg_temp.id('conf'), 'cbbd_conference_id', 9002)))))$$,
  '22023', null, 'a conference link that differs from the existing one is rejected');
select throws_ok($$select public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('program_links',
  jsonb_build_array(jsonb_build_object('program_id', pg_temp.id('sync-old'), 'cbbd_team_id', 9103)))))$$,
  '22023', null, 'a program link that differs from the existing one is rejected');
select throws_ok(format('select public.sync_season_teams(%L::jsonb)',
    pg_temp.payload(2040, jsonb_build_object('new_programs', jsonb_build_array(p)))), '23505', null, d)
from (values
  ('{"name": "Sync Other", "cbbd_team_id": 9104}'::jsonb, 'a new program whose slug is taken is rejected'),
  ('{"name": "Sync Another", "cbbd_team_id": 9101}', 'a new program whose CBBD id is taken is rejected')
) v (p, d);

-- ---------------------------------------------------------------------------
-- Frozen year: links only
-- ---------------------------------------------------------------------------
select public.publish_team_stat_snapshot(public.ingest_team_stat_snapshot(jsonb_build_object(
  'year', 2041, 'source', 'cbbd', 'as_of', '2041-01-01', 'teams', (
    select jsonb_agg('{"possessions": 69.1, "rpi_rank": 178, "schedule_strength_rank": 308, "three_point_pct": 0.341,
      "two_point_pct": 0.512, "free_throw_pct": 0.701, "two_point_attempt_pct": 0.623, "offensive_rebound_pct": 0.288,
      "draw_foul_pct": 0.201, "defensive_rebound_pct": 0.712, "opp_three_point_pct": 0.336, "opp_two_point_pct": 0.498,
      "cause_turnover_pct": 0.165, "commit_foul_pct": 0.198}'::jsonb || jsonb_build_object('team_id', t.id))
    from public.teams t where t.year_id = pg_temp.id('frozen')))));

select is(public.sync_season_teams(pg_temp.payload(2041, jsonb_build_object(
    'conference_links', jsonb_build_array(
      jsonb_build_object('conference_id', pg_temp.id('conf2'), 'cbbd_conference_id', 9003)),
    'program_links', jsonb_build_array(
      jsonb_build_object('program_id', pg_temp.id('sync-frozen'), 'cbbd_team_id', 9105))))),
  pg_temp.counts(1, 1, 0, 0, 0, 0), 'a frozen year still takes links');
select throws_ok(format('select public.sync_season_teams(%L::jsonb)', pg_temp.payload(2041, k)), '22023',
  'year 2041 has a published snapshot: only links can be written', 'a frozen year rejects ' || d)
from (values
  (jsonb_build_object('teams', jsonb_build_array(pg_temp.team())), 'teams'),
  ('{"new_programs": [{"name": "Sync Late", "cbbd_team_id": 9106}]}'::jsonb, 'new programs'),
  (jsonb_build_object('program_names', jsonb_build_array(
    jsonb_build_object('program_id', pg_temp.id('sync-frozen'), 'name', 'Sync Thawed'))), 'program names')
) v (k, d);

-- ---------------------------------------------------------------------------
-- The frozen check locks the year's snapshots, so a publish waits for the sync
-- (xmax is set once this transaction has locked the row)
-- ---------------------------------------------------------------------------
select tests.clear_authentication();
insert into public.team_stat_snapshots (year_id, source, as_of) values (pg_temp.id('open'), 'cbbd', '2040-01-01');
select tests.authenticate_as_service_role();
select public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('program_links', jsonb_build_array(
  jsonb_build_object('program_id', pg_temp.id('sync-old'), 'cbbd_team_id', 9101)))));
select is((select xmax::text from public.team_stat_snapshots where year_id = pg_temp.id('open')), '0',
  'a run with only links locks no snapshot');
select public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('program_names', jsonb_build_array(
  jsonb_build_object('program_id', pg_temp.id('sync-old'), 'name', 'Sync Renamed')))));
select isnt((select xmax::text from public.team_stat_snapshots where year_id = pg_temp.id('open')), '0',
  'any other run locks the year''s snapshots');

-- ---------------------------------------------------------------------------
-- Names handed on within a conference: each team takes one that the next still holds
-- ---------------------------------------------------------------------------
select tests.clear_authentication();
insert into fx values ('chain', tests.create_year(2042));
with p as (
  insert into public.programs (slug, name) values ('chain-a', 'Chain A'), ('chain-b', 'Chain B') returning slug, id
)
insert into fx select slug, id from p;
insert into public.teams (name, year_id, conference_id, program_id)
select p.name, pg_temp.id('chain'), pg_temp.id('conf'), p.id from public.programs p where p.slug in ('chain-a', 'chain-b');
select tests.authenticate_as_service_role();
select is(public.sync_season_teams(pg_temp.payload(2042, jsonb_build_object(
    'new_programs', '[{"name": "Chain New", "cbbd_team_id": 9201}]'::jsonb,
    'teams', jsonb_build_array(
      (pg_temp.team() - 'program_id') || '{"cbbd_team_id": 9201, "name": "Chain A"}',
      pg_temp.team(jsonb_build_object('program_id', pg_temp.id('chain-a'), 'name', 'Chain B')),
      pg_temp.team(jsonb_build_object('program_id', pg_temp.id('chain-b'), 'name', 'Chain C')))))),
  pg_temp.counts(0, 0, 1, 0, 1, 2), 'teams can take names that other teams give up');
select results_eq(
  $$select p.slug, t.name::text from public.teams t join public.programs p on p.id = t.program_id
    where t.year_id = pg_temp.id('chain') order by p.slug$$,
  $$values ('chain-a'::text, 'Chain B'::text), ('chain-b', 'Chain C'), ('chain-new', 'Chain A')$$,
  'every team ends with its own new name');
select throws_ok($$select public.sync_season_teams(pg_temp.payload(2042, jsonb_build_object('teams', jsonb_build_array(
    pg_temp.team(jsonb_build_object('program_id', pg_temp.id('chain-a'), 'name', 'Chain C'))))))$$,
  '23505', null, 'a name that another team keeps is rejected');

-- ---------------------------------------------------------------------------
-- link_team_programs builds the same slug (test 29 covers the rest)
-- ---------------------------------------------------------------------------
select tests.clear_authentication();
select tests.create_team('Sync Other', pg_temp.id('open'), pg_temp.id('conf'));
select tests.authenticate_as_service_role();
select throws_ok($$select public.sync_season_teams(pg_temp.payload(2040, jsonb_build_object('teams',
  jsonb_build_array(pg_temp.team()))))$$, '22023',
  'year 2040 has teams with no program: run link_team_programs() first',
  'teams are rejected while the year has a team with no program');
select is(public.sync_season_teams(pg_temp.payload(2040)), pg_temp.counts(0, 0, 0, 0, 0, 0),
  'a payload without teams is still accepted then');
select is(public.link_team_programs(), 1, 'link_team_programs links a hand-inserted team as service_role');

select tests.clear_authentication();
select is((select program_id from public.teams where name = 'Sync Other'), pg_temp.id('sync-other'),
  'the hand-inserted team joins the program with its slug');

-- The sync renamed 'sync-old' and kept its slug, so the current name gives another slug.
-- Of two programs with the name, the one linked to CBBD is the school.
insert into public.programs (slug, name) values ('a-sync-renamed', 'Sync Renamed');
select tests.create_team('Sync Renamed', pg_temp.id('chain'), pg_temp.id('conf2'));
select public.link_team_programs();
select is((select program_id from public.teams where name = 'Sync Renamed' and year_id = pg_temp.id('chain')),
  pg_temp.id('sync-old'), 'a hand-inserted team joins the program that has its name');
select is((select count(*) from public.programs where slug = 'sync-renamed'), 0::bigint,
  'and creates no second program');

select * from finish();
rollback;
