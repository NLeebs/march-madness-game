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
