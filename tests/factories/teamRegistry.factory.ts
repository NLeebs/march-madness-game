import type { RegistryConference, RegistryProgram, RegistryTeam } from "@/models";
import ours2026 from "@/tests/fixtures/cbbd/ours-2026.json";

// Our conference names by key, as set_conference_keys() maps them
// (supabase/migrations/20261221141749_team_stats_schema.sql).
const CONFERENCE_NAMES = {
  acc: "ACC",
  americaEast: "America East",
  americanAthletic: "American Athletic",
  asun: "ASUN",
  atlantic10: "Atlantic 10",
  big12: "Big 12",
  bigEast: "Big East",
  bigSky: "Big Sky",
  bigSouth: "Big South",
  bigTen: "Big Ten",
  bigWest: "Big West",
  caa: "CAA",
  cusa: "CUSA",
  horizon: "Horizon",
  ivy: "Ivy League",
  maac: "MAAC",
  mac: "MAC",
  meac: "MEAC",
  missouriValley: "Missouri Valley",
  mountainWest: "Mountain West",
  nec: "NEC",
  ohioValley: "Ohio Valley",
  pac12: "Pac 12",
  patriot: "Patriot",
  sec: "SEC",
  southern: "Southern",
  southland: "Southland",
  summit: "Summit League",
  sunBelt: "Sun Belt",
  swac: "SWAC",
  wac: "WAC",
  wcc: "WCC",
};

const programId = (slug: string) => `program-${slug}`;
const conferenceId = (key: string) => `conference-${key}`;

/** All 32 of our conferences, none linked to CBBD. */
export function buildRegistryConferences(): RegistryConference[] {
  return Object.entries(CONFERENCE_NAMES).map(([key, conference]) => ({
    id: conferenceId(key),
    key,
    conference,
    cbbd_conference_id: null,
  }));
}

/** The programs of our 363 teams of 2026, none linked to CBBD. */
export function buildRegistryPrograms(): RegistryProgram[] {
  return ours2026.map(({ slug, name }) => ({ id: programId(slug), slug, name, cbbd_team_id: null }));
}

/** Our 363 teams of 2026; program and conference ids match the two builders above. */
export function buildRegistryTeams(): RegistryTeam[] {
  return ours2026.map(({ slug, conference, ...team }) => ({
    id: `team-${slug}`,
    program_id: programId(slug),
    conference_id: conferenceId(conference),
    ...team,
  }));
}
