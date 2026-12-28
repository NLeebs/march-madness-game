import type { CbbdConference, CbbdTeam } from "@/pipeline/sources/cbbd";
import type { LinkFile, RegistryConference, RegistryProgram } from "./types";

/** Our data, the link file and CBBD's season don't fit together; the message names the bad entry. */
export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryError";
  }
}

export interface ConferenceLinks {
  /** Links to store: conferences that have no CBBD id yet. */
  links: { conference_id: string; cbbd_conference_id: number }[];
  /** Every linked conference, stored or new. */
  byCbbdId: Map<number, RegistryConference>;
  /** Conferences CBBD calls something else. Report only. */
  renamed: { key: string; ours: string; cbbd: string }[];
}

export interface ProgramLinks {
  /** Links to store: programs that have no CBBD id yet. */
  links: { program_id: string; cbbd_team_id: number }[];
  /** Every linked program, stored or new. */
  byCbbdId: Map<number, RegistryProgram>;
  /** Programs with no CBBD id and no school of that name in the season. */
  unlinked: RegistryProgram[];
}

/** Links our conferences to CBBD through the link file; every season team must end up in one of ours. */
export function linkConferences(
  linkFile: LinkFile,
  conferences: RegistryConference[],
  cbbdConferences: CbbdConference[],
  seasonTeams: CbbdTeam[],
): ConferenceLinks {
  const cbbdById = new Map(cbbdConferences.map((conference) => [conference.id, conference]));
  const byKey = new Map(conferences.map((conference) => [conference.key, conference]));
  const byCbbdId = new Map<number, RegistryConference>();
  for (const conference of conferences) {
    if (conference.cbbd_conference_id !== null) byCbbdId.set(conference.cbbd_conference_id, conference);
  }

  const links: ConferenceLinks["links"] = [];
  for (const [key, cbbdId] of Object.entries(linkFile.conferences)) {
    const conference = byKey.get(key);
    if (!conference) throw new RegistryError(`link file: "${key}" is not one of our conference keys`);
    if (!cbbdById.has(cbbdId)) {
      throw new RegistryError(`link file: conference "${key}" has id ${cbbdId}, which CBBD doesn't have`);
    }
    if (conference.cbbd_conference_id === cbbdId) continue;
    if (conference.cbbd_conference_id !== null) {
      throw new RegistryError(
        `link file: conference "${key}" has id ${cbbdId}, but it is already linked to ${conference.cbbd_conference_id}`,
      );
    }
    const other = byCbbdId.get(cbbdId);
    if (other) {
      throw new RegistryError(`conferences "${other.key}" and "${key}" both link to CBBD conference ${cbbdId}`);
    }
    byCbbdId.set(cbbdId, conference);
    links.push({ conference_id: conference.id, cbbd_conference_id: cbbdId });
  }

  for (const team of seasonTeams) {
    if (team.conferenceId === null) throw new RegistryError(`CBBD gives ${team.school} no conference`);
    if (!byCbbdId.has(team.conferenceId)) {
      throw new RegistryError(
        `unknown CBBD conference ${team.conference ?? team.conferenceId}: add it to the link file (${team.school} plays in it)`,
      );
    }
  }

  const renamed: ConferenceLinks["renamed"] = [];
  for (const [cbbdId, { key, conference }] of byCbbdId) {
    const cbbd = cbbdById.get(cbbdId)?.shortName;
    if (key !== null && cbbd !== undefined && cbbd !== conference) renamed.push({ key, ours: conference, cbbd });
  }
  return { links, byCbbdId, renamed };
}

/**
 * Links our programs to CBBD's teams of a season. Names (the link file's, else our own) are
 * matched only for programs with no CBBD id; a linked program is never matched by name, so
 * CBBD may rename its school or stop listing it.
 */
export function linkPrograms(
  linkFile: LinkFile,
  programs: RegistryProgram[],
  seasonTeams: CbbdTeam[],
): ProgramLinks {
  const teamBySchool = new Map(seasonTeams.map((team) => [team.school, team]));
  const programBySlug = new Map(programs.map((program) => [program.slug, program]));
  for (const [slug, school] of Object.entries(linkFile.programs)) {
    const program = programBySlug.get(slug);
    if (!program) throw new RegistryError(`link file: "${slug}" is not one of our program slugs`);
    const team = teamBySchool.get(school);
    if (!team) {
      if (program.cbbd_team_id !== null) continue;
      throw new RegistryError(`link file: program "${slug}" has school "${school}", which is not in CBBD's season`);
    }
    if (program.cbbd_team_id !== null && program.cbbd_team_id !== team.id) {
      throw new RegistryError(
        `link file: program "${slug}" has school "${school}" (CBBD team ${team.id}), but it is already linked to ${program.cbbd_team_id}`,
      );
    }
  }

  const byCbbdId = new Map<number, RegistryProgram>();
  for (const program of programs) {
    if (program.cbbd_team_id !== null) byCbbdId.set(program.cbbd_team_id, program);
  }

  const links: ProgramLinks["links"] = [];
  const unlinked: RegistryProgram[] = [];
  for (const program of programs) {
    if (program.cbbd_team_id !== null) continue;
    const team = teamBySchool.get(linkFile.programs[program.slug] ?? program.name);
    if (!team) {
      unlinked.push(program);
      continue;
    }
    const other = byCbbdId.get(team.id);
    if (other) {
      throw new RegistryError(
        `programs "${other.slug}" and "${program.slug}" both link to CBBD team ${team.id} (${team.school})`,
      );
    }
    byCbbdId.set(team.id, program);
    links.push({ program_id: program.id, cbbd_team_id: team.id });
  }
  return { links, byCbbdId, unlinked };
}
