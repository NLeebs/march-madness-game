-- Team stats pipeline step 2 (docs/superpowers/specs/2026-12-22-team-stats-step2-design.md).
-- Functions only: the deployed app calls none of them, and link_team_programs behaves as before.

-- ---------------------------------------------------------------------------
-- program_slug: the one place a program's slug is computed from its name.
-- Lower case, runs of other characters as one dash (accented letters drop out).
-- ---------------------------------------------------------------------------
create function public.program_slug(name text) returns text
language sql immutable security invoker set search_path = '' as $$
  select trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'))
$$;

revoke execute on function public.program_slug(text) from public, anon, authenticated;
grant execute on function public.program_slug(text) to service_role;

-- As in 20261221141749, with the slug from program_slug, and a program's name matched before its slug.
-- Creates programs for teams with no program_id and links them; returns teams linked.
-- sync_season_teams renames programs and keeps their slugs, so a school's current name can
-- give another slug. If programs share a name, the one linked to CBBD is taken.
-- Four schools changed name in 2025; their old names join the new name's program.
-- programs.name follows the program's team in the latest year. Writes teams only
-- when a row is unlinked, so a re-run fires no stats change tracking.
-- sync_season_teams links the teams it writes; this is for rows inserted by hand.
create or replace function public.link_team_programs() returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_aliases constant jsonb := '{
    "Grambling State": "Grambling",
    "UIC": "Illinois Chicago",
    "Central Connecticut State": "Central Connecticut",
    "Texas A&M-Commerce": "East Texas A&M"
  }';
  v_linked integer;
begin
  if not exists (select 1 from public.teams where program_id is null) then
    return 0;
  end if;

  with keyed as (
    select coalesce(v_aliases ->> t.name::text, t.name::text) as program_name, y.year
    from public.teams t
    join public.years y on y.id = t.year_id
    where t.program_id is null
      and not exists (select 1 from public.programs p where p.name = t.name::text)
  )
  insert into public.programs (slug, name)
  select distinct on (slug) slug, program_name
  from (
    select public.program_slug(program_name) as slug, program_name, year
    from keyed
  ) s
  order by slug, year desc
  on conflict (slug) do nothing;

  update public.teams t
  set program_id = coalesce(
    (select p.id from public.programs p where p.name = t.name::text
     order by p.cbbd_team_id is null, p.slug limit 1),
    (select p.id from public.programs p
     where p.slug = public.program_slug(coalesce(v_aliases ->> t.name::text, t.name::text))))
  where t.program_id is null;
  get diagnostics v_linked = row_count;

  update public.programs p
  set name = latest.name
  from (
    select distinct on (t.program_id) t.program_id, t.name::text as name
    from public.teams t
    join public.years y on y.id = t.year_id
    where t.program_id is not null
    order by t.program_id, y.year desc
  ) latest
  where latest.program_id = p.id and p.name is distinct from latest.name;

  return v_linked;
end $$;

-- ---------------------------------------------------------------------------
-- sync_season_teams: applies one season's team registry changes in one transaction
-- and returns how many rows each part changed. Payload (every key required, lists
-- may be empty):
--   { "year": 2027,
--     "conference_links": [ { "conference_id": uuid, "cbbd_conference_id": int } ],
--     "program_links":    [ { "program_id": uuid, "cbbd_team_id": int } ],
--     "new_programs":     [ { "name": text, "cbbd_team_id": int } ],
--     "program_names":    [ { "program_id": uuid, "name": text } ],
--     "teams": [ { "program_id": uuid  or  "cbbd_team_id": int, "name": text,
--                  "mascot", "primary_color", "secondary_color", "team_logo": text or null,
--                  "conference_id": uuid } ] }
-- A team's cbbd_team_id names a program linked already or by this payload.
-- Strict like ingest_team_stat_snapshot: a bad payload raises 22023, except a colour
-- that is not #rrggbb, which raises 23514 through the table's check.
-- * A link is set once: an existing different CBBD id raises.
-- * A new program already stored with the same slug and CBBD id is skipped, so a
--   re-run is a no-op; any other clash raises 23505 through the unique constraints.
-- * A null never replaces a stored value, and teams not in the payload are kept.
-- * A year with a published snapshot is frozen: only links may be written.
-- * Teams are refused while the year has a team with no program (link_team_programs()).
-- * Teams may take names that other teams in the payload give up; a name kept by another
--   team of the same conference raises 23505.
-- * With no team to change, no teams statement runs: the change-tracking triggers
--   fire even for zero rows and would queue a full stats rebuild.
-- ---------------------------------------------------------------------------
create function public.sync_season_teams(payload jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  -- Each list's keys and types; "ref" keys are optional, checked for teams below.
  v_lists constant jsonb := '{
    "conference_links": {"conference_id": "uuid", "cbbd_conference_id": "int"},
    "program_links": {"program_id": "uuid", "cbbd_team_id": "int"},
    "new_programs": {"name": "text", "cbbd_team_id": "int"},
    "program_names": {"program_id": "uuid", "name": "text"},
    "teams": {"program_id": "uuid ref", "cbbd_team_id": "int ref", "name": "text", "mascot": "text or null",
              "primary_color": "text or null", "secondary_color": "text or null", "conference_id": "uuid",
              "team_logo": "text or null"}
  }';
  v_list text;
  v_keys jsonb;
  v_bad text;
  v_year_id uuid;
  v_changes jsonb;
  v_conferences_linked integer;
  v_programs_linked integer;
  v_programs_created integer;
  v_programs_renamed integer;
  v_teams_inserted integer;
  v_teams_updated integer;
begin
  -- Shape: keys and types
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'sync_season_teams: payload must be an object' using errcode = '22023';
  end if;

  select string_agg(k, ', ') into v_bad
  from jsonb_object_keys(payload) k
  where k <> 'year' and not v_lists ? k;
  if v_bad is not null then
    raise exception 'sync_season_teams: unknown keys: %', v_bad using errcode = '22023';
  end if;

  if jsonb_typeof(payload -> 'year') is distinct from 'number' then
    raise exception 'sync_season_teams: year must be a number' using errcode = '22023';
  end if;

  for v_list, v_keys in select key, value from jsonb_each(v_lists) loop
    if jsonb_typeof(payload -> v_list) is distinct from 'array' then
      raise exception 'sync_season_teams: % must be an array', v_list using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(payload -> v_list) e where jsonb_typeof(e) <> 'object') then
      raise exception 'sync_season_teams: every entry of % must be an object', v_list using errcode = '22023';
    end if;

    select string_agg(distinct k, ', ') into v_bad
    from jsonb_array_elements(payload -> v_list) e, jsonb_object_keys(e) k
    where not v_keys ? k;
    if v_bad is not null then
      raise exception 'sync_season_teams: unknown % keys: %', v_list, v_bad using errcode = '22023';
    end if;

    select string_agg(distinct format('%s (%s)', t.key, t.type), ', ') into v_bad
    from jsonb_array_elements(payload -> v_list) e, jsonb_each_text(v_keys) t (key, type)
    where not case
      when t.type like '% ref' and not e ? t.key then true
      when t.type = 'text or null' then coalesce(jsonb_typeof(e -> t.key) in ('string', 'null'), false)
      when t.type = 'text' then coalesce(jsonb_typeof(e -> t.key) = 'string' and btrim(e ->> t.key) <> '', false)
      when t.type like 'uuid%' then coalesce(jsonb_typeof(e -> t.key) = 'string'
        and (e ->> t.key) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
      -- int: at most 9 digits, so it always fits the column
      else coalesce(jsonb_typeof(e -> t.key) = 'number' and (e ->> t.key) ~ '^[0-9]{1,9}$', false)
    end;
    if v_bad is not null then
      raise exception 'sync_season_teams: missing or invalid % values: %', v_list, v_bad using errcode = '22023';
    end if;
  end loop;

  if exists (select 1 from jsonb_array_elements(payload -> 'teams') e
             where (e ? 'program_id') = (e ? 'cbbd_team_id')) then
    raise exception 'sync_season_teams: every team needs exactly one of program_id and cbbd_team_id'
      using errcode = '22023';
  end if;

  -- Year: known, and open unless the payload only links
  select id into v_year_id from public.years where year = (payload ->> 'year')::numeric;
  if v_year_id is null then
    raise exception 'no years row for %', payload ->> 'year' using errcode = 'P0002';
  end if;
  if payload -> 'teams' <> '[]' or payload -> 'new_programs' <> '[]' or payload -> 'program_names' <> '[]' then
    -- Wait for a publish in progress; the check is its own statement so that it sees the result.
    perform 1 from public.team_stat_snapshots where year_id = v_year_id for update;
    if exists (select 1 from public.team_stat_snapshots where year_id = v_year_id and status = 'published') then
      raise exception 'year % has a published snapshot: only links can be written', payload ->> 'year'
        using errcode = '22023';
    end if;
  end if;

  -- An unlinked team matches no payload entry, so its school would get a second row
  if payload -> 'teams' <> '[]'
     and exists (select 1 from public.teams where year_id = v_year_id and program_id is null) then
    raise exception 'year % has teams with no program: run link_team_programs() first', payload ->> 'year'
      using errcode = '22023';
  end if;

  -- Ids: known, and used once per list (one row can't take two values)
  select string_agg(distinct r.id::text, ', ') into v_bad
  from (
    select (e ->> 'conference_id')::uuid as id
    from jsonb_array_elements((payload -> 'conference_links') || (payload -> 'teams')) e
  ) r
  where not exists (select 1 from public.conferences c where c.id = r.id);
  if v_bad is not null then
    raise exception 'sync_season_teams: unknown conferences: %', v_bad using errcode = '22023';
  end if;

  select string_agg(distinct r.id::text, ', ') into v_bad
  from (
    select (e ->> 'program_id')::uuid as id
    from jsonb_array_elements((payload -> 'program_links') || (payload -> 'program_names') || (payload -> 'teams')) e
    where e ? 'program_id'
  ) r
  where not exists (select 1 from public.programs p where p.id = r.id);
  if v_bad is not null then
    raise exception 'sync_season_teams: unknown programs: %', v_bad using errcode = '22023';
  end if;

  select string_agg(d.id::text, ', ') into v_bad
  from (
    select (e ->> 'conference_id')::uuid as id from jsonb_array_elements(payload -> 'conference_links') e
    group by 1 having count(*) > 1
    union all
    select (e ->> 'program_id')::uuid from jsonb_array_elements(payload -> 'program_links') e
    group by 1 having count(*) > 1
    union all
    select (e ->> 'program_id')::uuid from jsonb_array_elements(payload -> 'program_names') e
    group by 1 having count(*) > 1
  ) d;
  if v_bad is not null then
    raise exception 'sync_season_teams: ids appear more than once in a list: %', v_bad using errcode = '22023';
  end if;

  -- Links: set once, never changed
  select string_agg(c.conference::text, ', ') into v_bad
  from jsonb_array_elements(payload -> 'conference_links') e
  join public.conferences c on c.id = (e ->> 'conference_id')::uuid
  where c.cbbd_conference_id <> (e ->> 'cbbd_conference_id')::integer;
  if v_bad is not null then
    raise exception 'sync_season_teams: conferences already linked to another CBBD id: %', v_bad
      using errcode = '22023';
  end if;

  select string_agg(p.slug, ', ') into v_bad
  from jsonb_array_elements(payload -> 'program_links') e
  join public.programs p on p.id = (e ->> 'program_id')::uuid
  where p.cbbd_team_id <> (e ->> 'cbbd_team_id')::integer;
  if v_bad is not null then
    raise exception 'sync_season_teams: programs already linked to another CBBD id: %', v_bad
      using errcode = '22023';
  end if;

  update public.conferences c
  set cbbd_conference_id = (e ->> 'cbbd_conference_id')::integer
  from jsonb_array_elements(payload -> 'conference_links') e
  where c.id = (e ->> 'conference_id')::uuid and c.cbbd_conference_id is null;
  get diagnostics v_conferences_linked = row_count;

  update public.programs p
  set cbbd_team_id = (e ->> 'cbbd_team_id')::integer
  from jsonb_array_elements(payload -> 'program_links') e
  where p.id = (e ->> 'program_id')::uuid and p.cbbd_team_id is null;
  get diagnostics v_programs_linked = row_count;

  -- Programs
  insert into public.programs (slug, name, cbbd_team_id)
  select n.slug, n.name, n.cbbd_team_id
  from (
    select public.program_slug(e ->> 'name') as slug, e ->> 'name' as name,
           (e ->> 'cbbd_team_id')::integer as cbbd_team_id
    from jsonb_array_elements(payload -> 'new_programs') e
  ) n
  where not exists (
    select 1 from public.programs p where p.slug = n.slug and p.cbbd_team_id = n.cbbd_team_id);
  get diagnostics v_programs_created = row_count;

  update public.programs p
  set name = e ->> 'name'
  from jsonb_array_elements(payload -> 'program_names') e
  where p.id = (e ->> 'program_id')::uuid and p.name is distinct from e ->> 'name';
  get diagnostics v_programs_renamed = row_count;

  -- Teams: every entry must resolve to its own program
  select string_agg(e ->> 'cbbd_team_id', ', ') into v_bad
  from jsonb_array_elements(payload -> 'teams') e
  where e ? 'cbbd_team_id'
    and not exists (select 1 from public.programs p where p.cbbd_team_id = (e ->> 'cbbd_team_id')::integer);
  if v_bad is not null then
    raise exception 'sync_season_teams: no program has these CBBD team ids: %', v_bad using errcode = '22023';
  end if;

  select string_agg(d.slug, ', ') into v_bad
  from (
    select p.slug
    from jsonb_array_elements(payload -> 'teams') e
    join public.programs p
      on p.id = (e ->> 'program_id')::uuid or p.cbbd_team_id = (e ->> 'cbbd_team_id')::integer
    group by p.slug having count(*) > 1
  ) d;
  if v_bad is not null then
    raise exception 'sync_season_teams: programs with more than one team: %', v_bad using errcode = '22023';
  end if;

  -- The entries that insert or change a row
  select jsonb_agg(e || jsonb_build_object('program_id', p.id)),
         count(*) filter (where t.id is null), count(*) filter (where t.id is not null)
  into v_changes, v_teams_inserted, v_teams_updated
  from jsonb_array_elements(payload -> 'teams') e
  join public.programs p
    on p.id = (e ->> 'program_id')::uuid or p.cbbd_team_id = (e ->> 'cbbd_team_id')::integer
  left join public.teams t on t.program_id = p.id and t.year_id = v_year_id
  where t.id is null
     or (t.name::text, t.conference_id, t.mascot, t.primary_color, t.secondary_color, t.team_logo)
        is distinct from
        (e ->> 'name', (e ->> 'conference_id')::uuid, coalesce(e ->> 'mascot', t.mascot),
         coalesce(e ->> 'primary_color', t.primary_color), coalesce(e ->> 'secondary_color', t.secondary_color),
         coalesce(e ->> 'team_logo', t.team_logo));

  if v_changes is not null then
    -- Names are unique per conference and year, and checked row by row: a row whose name
    -- another entry takes gives it up first. A row that keeps its name still clashes (23505).
    update public.teams t
    set name = t.id::text
    from jsonb_array_elements(v_changes) own, jsonb_array_elements(v_changes) taker
    where t.year_id = v_year_id
      and t.program_id = (own ->> 'program_id')::uuid
      and taker ->> 'program_id' <> own ->> 'program_id'
      and taker ->> 'name' = t.name::text
      and (taker ->> 'conference_id')::uuid = t.conference_id;

    insert into public.teams as t (
      program_id, year_id, name, conference_id, mascot, primary_color, secondary_color, team_logo)
    select (e ->> 'program_id')::uuid, v_year_id, e ->> 'name', (e ->> 'conference_id')::uuid,
      e ->> 'mascot', e ->> 'primary_color', e ->> 'secondary_color', e ->> 'team_logo'
    from jsonb_array_elements(v_changes) e
    on conflict (program_id, year_id) where program_id is not null do update
    set name = excluded.name,
        conference_id = excluded.conference_id,
        mascot = coalesce(excluded.mascot, t.mascot),
        primary_color = coalesce(excluded.primary_color, t.primary_color),
        secondary_color = coalesce(excluded.secondary_color, t.secondary_color),
        team_logo = coalesce(excluded.team_logo, t.team_logo);
  end if;

  return jsonb_build_object(
    'conferences_linked', v_conferences_linked,
    'programs_linked', v_programs_linked,
    'programs_created', v_programs_created,
    'programs_renamed', v_programs_renamed,
    'teams_inserted', v_teams_inserted,
    'teams_updated', v_teams_updated);
end $$;

revoke execute on function public.sync_season_teams(jsonb) from public, anon, authenticated;
grant execute on function public.sync_season_teams(jsonb) to service_role;
