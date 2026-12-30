import type { getYears } from "@/application/useCases";
import type { ConferenceMap } from "@/models";
import { POWER_CONFERENCE_LIST } from "@/src/constants";
import { buildLeague } from "@/tests/factories/league.factory";

export const E2E_YEARS: Awaited<ReturnType<typeof getYears>> = [
  { id: "e2e00000-0000-4000-8000-000000002024", year: 2024, statsAsOf: "2024-03-17", isComplete: true },
  { id: "e2e00000-0000-4000-8000-000000002025", year: 2025, statsAsOf: "2025-03-16", isComplete: true },
  // Mid-season, with the longest label a year can have: never the default.
  { id: "e2e00000-0000-4000-8000-000000002026", year: 2026, statsAsOf: "2026-03-14", isComplete: false },
];

const LOGO = "/team-logos/duke.png";

function withLogos(teamStats: ConferenceMap): ConferenceMap {
  const out: ConferenceMap = {};
  for (const [conference, teams] of Object.entries(teamStats)) {
    out[conference] = {};
    for (const [name, stats] of Object.entries(teams)) {
      out[conference][name] = { ...stats, logo: LOGO };
    }
  }
  return out;
}

/**
 * RegularSeason renders the real power-conference keys and crashes if one is
 * missing, so conf02.. are renamed to them. conf01 stays a non-power conference.
 */
function withPowerConferenceNames(teamStats: ConferenceMap): ConferenceMap {
  const out: ConferenceMap = {};
  const powerNames = [...POWER_CONFERENCE_LIST];
  for (const [conference, teams] of Object.entries(teamStats)) {
    const index = Number(conference.replace("conf", "")) - 2;
    out[index >= 0 && index < powerNames.length ? powerNames[index] : conference] = teams;
  }
  return out;
}

/** Latest years: the whole league. Older year: the same league without conf01. */
export function e2eTeamStats(yearId: string): ConferenceMap {
  const league = withPowerConferenceNames(withLogos(buildLeague().teamStats));
  if (yearId === "e2e00000-0000-4000-8000-000000002024") {
    delete league.conf01;
  }
  return league;
}

/** The normal league with conf01 cut to its first team: Selection Sunday rejects it (step 8b crash test). */
export function e2eOneTeamConferenceStats(yearId: string): ConferenceMap {
  const league = e2eTeamStats(yearId);
  if (league.conf01) {
    const [first] = Object.keys(league.conf01);
    league.conf01 = { [first]: league.conf01[first] };
  }
  return league;
}

/** The normal league where no team has a logo file, like a school new to Division I. */
export function e2eMissingLogoStats(yearId: string): ConferenceMap {
  const league = e2eTeamStats(yearId);
  for (const teams of Object.values(league)) {
    for (const stats of Object.values(teams)) stats.logo = "/team-logos/no-such-school.png";
  }
  return league;
}
