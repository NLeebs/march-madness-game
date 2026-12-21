-- Team stats pipeline step 1a (docs/superpowers/specs/2026-12-18-team-stats-step0-1a-design.md).
-- Additive only: the deployed app still reads Firebase and its copy script still
-- inserts teams without the new columns, so every new column is nullable.

-- ---------------------------------------------------------------------------
-- programs: one row per school, ever (identity only; per-season details stay on teams)
-- ---------------------------------------------------------------------------
create table public.programs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique constraint programs_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  cbbd_team_id integer unique,
  created_at timestamptz not null default now()
);

alter table public.programs enable row level security;
create policy programs_select_public on public.programs for select using (true);
revoke insert, update, delete on public.programs from anon, authenticated;

-- ---------------------------------------------------------------------------
-- teams: link to a program, plus per-season mascot and colours (filled in step 1b)
-- ---------------------------------------------------------------------------
alter table public.teams
  add column program_id uuid references public.programs (id),
  add column mascot text,
  add column primary_color text constraint teams_primary_color_format check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  add column secondary_color text constraint teams_secondary_color_format check (secondary_color ~ '^#[0-9a-fA-F]{6}$');

create unique index teams_program_id_year_id_unique on public.teams (program_id, year_id)
  where program_id is not null;

-- ---------------------------------------------------------------------------
-- conferences: the camelCase key the ConferenceMap uses, and the CBBD id (step 2)
-- ---------------------------------------------------------------------------
alter table public.conferences
  add column key text unique constraint conferences_key_format check (key ~ '^[a-z][a-zA-Z0-9]*$'),
  add column cbbd_conference_id integer unique;

-- Sets conferences.key from the map the Firebase copy script uses
-- (conferenceNameMap in scripts/migrations/firebaseToSupabaseTeamMigration.mjs),
-- only where key is null. Raises when the table has rows but a mapped name matches
-- no row or several, so a renamed conference fails the migration instead of
-- silently leaving keys unset. An empty table (local, CI) sets nothing.
create function public.set_conference_keys() returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_map constant jsonb := '{
    "ACC": "acc", "America East": "americaEast", "American Athletic": "americanAthletic",
    "ASUN": "asun", "Atlantic 10": "atlantic10", "Big 12": "big12", "Big East": "bigEast",
    "Big Sky": "bigSky", "Big South": "bigSouth", "Big Ten": "bigTen", "Big West": "bigWest",
    "CAA": "caa", "CUSA": "cusa", "Horizon": "horizon", "Ivy League": "ivy", "MAAC": "maac",
    "MAC": "mac", "MEAC": "meac", "Missouri Valley": "missouriValley",
    "Mountain West": "mountainWest", "NEC": "nec", "Ohio Valley": "ohioValley",
    "Pac 12": "pac12", "Patriot": "patriot", "SEC": "sec", "Southern": "southern",
    "Southland": "southland", "Summit League": "summit", "Sun Belt": "sunBelt",
    "SWAC": "swac", "WAC": "wac", "WCC": "wcc"
  }';
  v_unmatched text;
  v_set integer;
begin
  if not exists (select 1 from public.conferences) then
    return 0;
  end if;

  select string_agg(m.key, ', ' order by m.key) into v_unmatched
  from jsonb_each_text(v_map) m
  where (select count(*) from public.conferences c where c.conference = m.key) <> 1;
  if v_unmatched is not null then
    raise exception 'set_conference_keys: these conference names match no row or several: %', v_unmatched;
  end if;

  update public.conferences c
  set key = m.value
  from jsonb_each_text(v_map) m
  where c.conference = m.key and c.key is null;
  get diagnostics v_set = row_count;
  return v_set;
end $$;

-- One-off: only this migration calls it.
revoke execute on function public.set_conference_keys() from public, anon, authenticated, service_role;

-- Creates programs for teams with no program_id and links them; returns teams linked.
-- Four schools changed name in 2025; their old names join the new name's program.
-- A program is found by slug: lower case, runs of other characters as one dash.
-- programs.name follows the program's team in the latest year. Writes teams only
-- when a row is unlinked, so a re-run fires no stats change tracking.
-- Until step 2's team registry, scripts that insert teams call this afterwards.
create function public.link_team_programs() returns integer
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
  )
  insert into public.programs (slug, name)
  select distinct on (slug) slug, program_name
  from (
    select trim(both '-' from regexp_replace(lower(program_name), '[^a-z0-9]+', '-', 'g')) as slug,
           program_name, year
    from keyed
  ) s
  order by slug, year desc
  on conflict (slug) do nothing;

  update public.teams t
  set program_id = p.id
  from public.programs p
  where t.program_id is null
    and p.slug = trim(both '-' from regexp_replace(
          lower(coalesce(v_aliases ->> t.name::text, t.name::text)), '[^a-z0-9]+', '-', 'g'));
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

revoke execute on function public.link_team_programs() from public, anon, authenticated;
grant execute on function public.link_team_programs() to service_role;

select public.set_conference_keys();
select public.link_team_programs();

-- ---------------------------------------------------------------------------
-- Stat snapshots: one per pipeline run (or backfilled year). A draft becomes
-- visible to clients only when published; a year has at most one final snapshot.
-- ---------------------------------------------------------------------------
create table public.team_stat_snapshots (
  id uuid primary key default gen_random_uuid(),
  year_id uuid not null references public.years (id) on delete cascade,
  source text not null constraint team_stat_snapshots_source check (source in ('teamrankings', 'cbbd')),
  as_of date not null,
  status text not null default 'draft' constraint team_stat_snapshots_status check (status in ('draft', 'published')),
  is_final boolean not null default false,
  checks jsonb not null default '{}',
  created_at timestamptz not null default now(),
  published_at timestamptz,
  constraint team_stat_snapshots_published_at check ((status = 'published') = (published_at is not null)),
  constraint team_stat_snapshots_final_is_published check (not is_final or status = 'published')
);

create unique index team_stat_snapshots_one_final on public.team_stat_snapshots (year_id) where is_final;
create unique index team_stat_snapshots_one_draft on public.team_stat_snapshots (year_id, source, as_of)
  where status = 'draft';
create index team_stat_snapshots_latest_published on public.team_stat_snapshots (year_id, published_at desc)
  where status = 'published';

-- One row per team per snapshot. Ranks are over all Division I teams; percentages
-- are fractions. numeric(4,3) holds every TeamRankings value exactly.
create table public.team_season_stats (
  snapshot_id uuid not null references public.team_stat_snapshots (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete cascade,
  possessions numeric(4,1) not null check (possessions between 40 and 100),
  rpi_rank smallint not null check (rpi_rank between 1 and 500),
  schedule_strength_rank smallint not null check (schedule_strength_rank between 1 and 500),
  three_point_pct numeric(4,3) not null check (three_point_pct > 0 and three_point_pct < 1),
  two_point_pct numeric(4,3) not null check (two_point_pct > 0 and two_point_pct < 1),
  free_throw_pct numeric(4,3) not null check (free_throw_pct > 0 and free_throw_pct < 1),
  two_point_attempt_pct numeric(4,3) not null check (two_point_attempt_pct > 0 and two_point_attempt_pct < 1),
  offensive_rebound_pct numeric(4,3) not null check (offensive_rebound_pct > 0 and offensive_rebound_pct < 1),
  draw_foul_pct numeric(4,3) not null check (draw_foul_pct > 0 and draw_foul_pct < 1),
  defensive_rebound_pct numeric(4,3) not null check (defensive_rebound_pct > 0 and defensive_rebound_pct < 1),
  opp_three_point_pct numeric(4,3) not null check (opp_three_point_pct > 0 and opp_three_point_pct < 1),
  opp_two_point_pct numeric(4,3) not null check (opp_two_point_pct > 0 and opp_two_point_pct < 1),
  cause_turnover_pct numeric(4,3) not null check (cause_turnover_pct > 0 and cause_turnover_pct < 1),
  commit_foul_pct numeric(4,3) not null check (commit_foul_pct > 0 and commit_foul_pct < 1),
  primary key (snapshot_id, team_id)
);

create index team_season_stats_team_id_idx on public.team_season_stats (team_id);

alter table public.team_stat_snapshots enable row level security;
alter table public.team_season_stats enable row level security;
create policy team_stat_snapshots_select_published on public.team_stat_snapshots
  for select using (status = 'published');
create policy team_season_stats_select_published on public.team_season_stats
  for select using (exists (
    select 1 from public.team_stat_snapshots s where s.id = snapshot_id and s.status = 'published'));
revoke insert, update, delete on public.team_stat_snapshots, public.team_season_stats from anon, authenticated;

-- Creates a draft snapshot and its rows in one transaction; returns its id.
-- Strict: an unknown key, a missing stat, a stat that is not a JSON number, a rank
-- that is not whole or a value with more decimals than its column holds raises
-- (22023), so a pipeline typo fails loudly instead of dropping or rounding a stat.
-- An existing draft for the same (year, source, as_of) is replaced; published
-- snapshots are never touched. Payload:
--   { "year": 2026, "source": "teamrankings" | "cbbd", "as_of": "2026-03-15",
--     "checks": {} (optional), "teams": [ { "team_id": uuid, <14 stats> } ] }
create function public.ingest_team_stat_snapshot(payload jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_ranks constant text[] := array['rpi_rank', 'schedule_strength_rank'];
  v_pcts constant text[] := array[
    'three_point_pct', 'two_point_pct', 'free_throw_pct', 'two_point_attempt_pct',
    'offensive_rebound_pct', 'draw_foul_pct', 'defensive_rebound_pct', 'opp_three_point_pct',
    'opp_two_point_pct', 'cause_turnover_pct', 'commit_foul_pct'];
  v_stats constant text[] := array['possessions'] || v_ranks || v_pcts;
  v_bad text;
  v_year_id uuid;
  v_source text;
  v_as_of date;
  v_id uuid;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'ingest_team_stat_snapshot: payload must be an object' using errcode = '22023';
  end if;

  select string_agg(k, ', ') into v_bad
  from jsonb_object_keys(payload) k
  where k <> all (array['year', 'source', 'as_of', 'checks', 'teams']);
  if v_bad is not null then
    raise exception 'ingest_team_stat_snapshot: unknown keys: %', v_bad using errcode = '22023';
  end if;

  if jsonb_typeof(payload -> 'year') = 'number' then
    select id into v_year_id from public.years where year = (payload ->> 'year')::numeric;
  end if;
  if v_year_id is null then
    raise exception 'ingest_team_stat_snapshot: unknown year %', payload -> 'year' using errcode = '22023';
  end if;

  v_source := payload ->> 'source';
  if v_source is null or v_source not in ('teamrankings', 'cbbd') then
    raise exception 'ingest_team_stat_snapshot: source must be teamrankings or cbbd, got %', payload -> 'source'
      using errcode = '22023';
  end if;

  if jsonb_typeof(payload -> 'as_of') is distinct from 'string'
     or (payload ->> 'as_of') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'ingest_team_stat_snapshot: as_of must be a YYYY-MM-DD date' using errcode = '22023';
  end if;
  begin
    v_as_of := (payload ->> 'as_of')::date;
  exception when others then
    raise exception 'ingest_team_stat_snapshot: as_of is not a valid date: %', payload ->> 'as_of'
      using errcode = '22023';
  end;

  if payload ? 'checks' and jsonb_typeof(payload -> 'checks') <> 'object' then
    raise exception 'ingest_team_stat_snapshot: checks must be an object' using errcode = '22023';
  end if;

  if jsonb_typeof(payload -> 'teams') is distinct from 'array' or jsonb_array_length(payload -> 'teams') = 0 then
    raise exception 'ingest_team_stat_snapshot: teams must be a non-empty array' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(payload -> 'teams') e where jsonb_typeof(e) <> 'object') then
    raise exception 'ingest_team_stat_snapshot: every team must be an object' using errcode = '22023';
  end if;

  select string_agg(distinct k, ', ') into v_bad
  from jsonb_array_elements(payload -> 'teams') e, jsonb_object_keys(e) k
  where k <> all (array['team_id'] || v_stats);
  if v_bad is not null then
    raise exception 'ingest_team_stat_snapshot: unknown team keys: %', v_bad using errcode = '22023';
  end if;

  select string_agg(distinct k, ', ') into v_bad
  from jsonb_array_elements(payload -> 'teams') e, unnest(v_stats) k
  where jsonb_typeof(e -> k) is distinct from 'number'
     or (k = any (v_ranks) and (e ->> k)::numeric <> trunc((e ->> k)::numeric))
     or (k = 'possessions' and (e ->> k)::numeric <> round((e ->> k)::numeric, 1))
     or (k = any (v_pcts) and (e ->> k)::numeric <> round((e ->> k)::numeric, 3));
  if v_bad is not null then
    raise exception 'ingest_team_stat_snapshot: missing, non-number or over-precise stats: %', v_bad
      using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(payload -> 'teams') e
    where jsonb_typeof(e -> 'team_id') is distinct from 'string'
       or (e ->> 'team_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'ingest_team_stat_snapshot: every team needs a uuid team_id' using errcode = '22023';
  end if;

  select string_agg(team_id, ', ') into v_bad
  from (
    select e ->> 'team_id' as team_id
    from jsonb_array_elements(payload -> 'teams') e
    group by 1 having count(*) > 1
  ) d;
  if v_bad is not null then
    raise exception 'ingest_team_stat_snapshot: teams appear more than once: %', v_bad using errcode = '22023';
  end if;

  select string_agg(e ->> 'team_id', ', ') into v_bad
  from jsonb_array_elements(payload -> 'teams') e
  where not exists (
    select 1 from public.teams t where t.id = (e ->> 'team_id')::uuid and t.year_id = v_year_id);
  if v_bad is not null then
    raise exception 'ingest_team_stat_snapshot: not teams of this year: %', v_bad using errcode = '22023';
  end if;

  delete from public.team_stat_snapshots
  where year_id = v_year_id and source = v_source and as_of = v_as_of and status = 'draft';

  insert into public.team_stat_snapshots (year_id, source, as_of, checks)
  values (v_year_id, v_source, v_as_of, coalesce(payload -> 'checks', '{}'))
  returning id into v_id;

  insert into public.team_season_stats (
    snapshot_id, team_id, possessions, rpi_rank, schedule_strength_rank,
    three_point_pct, two_point_pct, free_throw_pct, two_point_attempt_pct, offensive_rebound_pct,
    draw_foul_pct, defensive_rebound_pct, opp_three_point_pct, opp_two_point_pct,
    cause_turnover_pct, commit_foul_pct)
  select v_id, (e ->> 'team_id')::uuid, (e ->> 'possessions')::numeric,
    (e ->> 'rpi_rank')::numeric, (e ->> 'schedule_strength_rank')::numeric,
    (e ->> 'three_point_pct')::numeric, (e ->> 'two_point_pct')::numeric,
    (e ->> 'free_throw_pct')::numeric, (e ->> 'two_point_attempt_pct')::numeric,
    (e ->> 'offensive_rebound_pct')::numeric, (e ->> 'draw_foul_pct')::numeric,
    (e ->> 'defensive_rebound_pct')::numeric, (e ->> 'opp_three_point_pct')::numeric,
    (e ->> 'opp_two_point_pct')::numeric, (e ->> 'cause_turnover_pct')::numeric,
    (e ->> 'commit_foul_pct')::numeric
  from jsonb_array_elements(payload -> 'teams') e;

  return v_id;
end $$;

revoke execute on function public.ingest_team_stat_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_team_stat_snapshot(jsonb) to service_role;

-- Draft -> published (and, with p_final, the year's final snapshot). Raises (22023)
-- for an unknown or already published snapshot, a snapshot missing any team of its
-- year (the app needs a complete map), or a second final snapshot for a year.
create function public.publish_team_stat_snapshot(p_snapshot_id uuid, p_final boolean default false)
returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_year_id uuid;
  v_status text;
  v_missing bigint;
begin
  select year_id, status into v_year_id, v_status
  from public.team_stat_snapshots where id = p_snapshot_id
  for update;
  if not found then
    raise exception 'publish_team_stat_snapshot: unknown snapshot %', p_snapshot_id using errcode = '22023';
  end if;
  if v_status <> 'draft' then
    raise exception 'publish_team_stat_snapshot: snapshot % is already published', p_snapshot_id
      using errcode = '22023';
  end if;

  select count(*) into v_missing
  from public.teams t
  where t.year_id = v_year_id
    and not exists (
      select 1 from public.team_season_stats s where s.snapshot_id = p_snapshot_id and s.team_id = t.id);
  if v_missing > 0 then
    raise exception 'publish_team_stat_snapshot: % teams of the year have no stats in snapshot %',
      v_missing, p_snapshot_id using errcode = '22023';
  end if;

  if p_final and exists (
    select 1 from public.team_stat_snapshots where year_id = v_year_id and is_final) then
    raise exception 'publish_team_stat_snapshot: the year already has a final snapshot' using errcode = '22023';
  end if;

  update public.team_stat_snapshots
  set status = 'published', published_at = now(), is_final = p_final
  where id = p_snapshot_id;
end $$;

revoke execute on function public.publish_team_stat_snapshot(uuid, boolean) from public, anon, authenticated;
grant execute on function public.publish_team_stat_snapshot(uuid, boolean) to service_role;
