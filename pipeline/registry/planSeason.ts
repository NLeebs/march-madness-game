import type { SyncSeasonTeamsPayload, SyncSeasonTeamsTeam } from "@/models/teamRegistry";
import type { CbbdConference, CbbdTeam } from "@/pipeline/sources/cbbd";
import { expandHexColour, isNearWhite, normaliseColour, pickTeamColours, placeCbbdColours } from "./colours";
import { linkConferences, linkPrograms, RegistryError } from "./link";
import type { ConferenceLinks, ProgramLinks } from "./link";
import type { ColourOverrides, LinkFile, LogoFile, RegistryConference, RegistryProgram, RegistryTeam } from "./types";

export interface SeasonInput {
  season: number;
  /** False previews a season whose `years` row isn't there yet: planned as open, with no rows. */
  yearExists: boolean;
  /** The season has a published snapshot, so only links may be written. */
  frozen: boolean;
  programs: RegistryProgram[];
  conferences: RegistryConference[];
  /** This season's rows. */
  teams: RegistryTeam[];
  /** Program id -> its latest `team_logo` before this season. */
  latestLogos: Map<string, string>;
  /** Program id -> our conference key in the latest season before this one. */
  previousConferences: Map<string, string>;
  cbbdTeams: CbbdTeam[];
  cbbdConferences: CbbdConference[];
  linkFile: LinkFile;
  colourOverrides: ColourOverrides;
  /** Program slug -> logo, for a program with no logo in this season's row or an earlier one. */
  logoFile: LogoFile;
  /** The logo paths that still hold the placeholder image. */
  placeholderLogos: ReadonlySet<string>;
}

type DetailField = "mascot" | "primary_color" | "secondary_color";

type AttentionIssue =
  | "no logo"
  | "placeholder logo"
  | "no primary colour"
  | "no mascot"
  | "colours swapped for readability"
  | "near-white primary colour";

/** What the report shows. Conferences are our key on our side, CBBD's abbreviation on theirs. */
export interface SeasonChanges {
  conferenceLinks: number;
  programLinks: number;
  newPrograms: { school: string; conference: string }[];
  added: { school: string; conference: string }[];
  /** Rows of this season that CBBD no longer lists. They are kept. */
  dropped: { name: string }[];
  /** Open season only: programs with a team last season, but no CBBD team and no row this season. */
  notInCbbd: { name: string }[];
  /** Teams in another conference than last season, whether or not this run writes it. Not a write list. */
  moved: { school: string; from: string; to: string }[];
  renamed: { from: string; to: string }[];
  /** Existing rows only: each value this run changes. A conference is given as our key. */
  detailChanges: {
    school: string;
    field: DetailField | "team_logo" | "conference";
    from: string | null;
    to: string | null;
  }[];
  /** Frozen season only. A `name` with a null `cbbd` is a team CBBD doesn't list. */
  differsFromCbbd: {
    name: string;
    field: "name" | DetailField | "conference";
    ours: string | null;
    cbbd: string | null;
  }[];
  /** Frozen season only: CBBD teams with no row this season. */
  cbbdOnly: string[];
  /**
   * What a snapshot will need, judged on the values after the write. In a frozen season only what
   * its rows lack, or have the placeholder logo for.
   */
  needsAttention: { school: string; issue: AttentionIssue }[];
  /** Open season only: teams that keep our colours instead of CBBD's, whether or not this run writes them. */
  colourOverrides: { school: string; primary: string; secondary: string }[];
  conferenceNames: { key: string; ours: string; cbbd: string }[];
}

export interface SeasonPlan {
  payload: SyncSeasonTeamsPayload;
  changes: SeasonChanges;
}

const DETAIL_FIELDS: DetailField[] = ["mascot", "primary_color", "secondary_color"];

/** A CBBD team next to what we hold for it. */
interface SeasonEntry {
  team: CbbdTeam;
  /** CBBD's abbreviation. */
  cbbdConference: string;
  conference: RegistryConference;
  program: RegistryProgram | undefined;
  /** The program's slug, or the one it will get. */
  slug: string;
  row: RegistryTeam | undefined;
  /** The details after a write: CBBD's, else the stored ones. Colour overrides are applied later. */
  details: Record<DetailField, string | null>;
  coloursSwapped: boolean;
}

/**
 * Plans one season's sync: the payload for `sync_season_teams` and the list of changes to report.
 * Throws a RegistryError when our data and CBBD's don't fit together.
 */
export function planSeason(input: SeasonInput): SeasonPlan {
  checkSeasonData(input);
  const conferenceLinks = linkConferences(
    input.linkFile,
    input.conferences,
    input.cbbdConferences,
    input.cbbdTeams,
  );
  const programLinks = linkPrograms(input.linkFile, input.programs, input.cbbdTeams);
  const plan: SeasonPlan = {
    payload: {
      year: input.season,
      conference_links: conferenceLinks.links,
      program_links: programLinks.links,
      new_programs: [],
      program_names: [],
      teams: [],
    },
    changes: {
      conferenceLinks: conferenceLinks.links.length,
      programLinks: programLinks.links.length,
      newPrograms: [],
      added: [],
      dropped: [],
      notInCbbd: [],
      moved: [],
      renamed: [],
      detailChanges: [],
      differsFromCbbd: [],
      cbbdOnly: [],
      needsAttention: [],
      colourOverrides: [],
      conferenceNames: conferenceLinks.renamed,
    },
  };

  checkAllLinked(input, programLinks.unlinked);
  const entries = matchSeason(input, conferenceLinks, programLinks);
  checkOverrideSlugs(input, entries);
  if (input.frozen) {
    compareFrozenSeason(input, entries, plan.changes);
  } else {
    planOpenSeason(input, entries, plan);
  }
  return plan;
}

/** Input the database would reject, or that can't be matched. */
function checkSeasonData({ teams, cbbdTeams }: SeasonInput): void {
  const schoolById = new Map<number, string>();
  for (const { id, school } of cbbdTeams) {
    if (school.trim() === "") throw new RegistryError(`CBBD team ${id} has no name`);
    const other = schoolById.get(id);
    if (other !== undefined) throw new RegistryError(`CBBD lists team ${id} twice: ${other} and ${school}`);
    schoolById.set(id, school);
  }
  const loose = teams.filter((team) => team.program_id === null);
  if (loose.length > 0) {
    throw new RegistryError(`teams with no program, run link_team_programs() first: ${namesOf(loose)}`);
  }
}

/**
 * An override must be able to apply: to a program of ours, to one this season's sync creates, or
 * in another season to a school in the logo file (Le Moyne joined Division I in 2023-24).
 */
function checkOverrideSlugs({ programs, colourOverrides, logoFile }: SeasonInput, entries: SeasonEntry[]): void {
  const slugs = new Set([...[...programs, ...entries].map(({ slug }) => slug), ...Object.keys(logoFile)]);
  for (const slug of Object.keys(colourOverrides)) {
    if (!slugs.has(slug)) throw new RegistryError(`colour overrides: "${slug}" is not one of our program slugs`);
  }
}

/** Every CBBD team of the season with our conference, program and row for it, by school. */
function matchSeason(
  { teams, cbbdTeams, cbbdConferences }: SeasonInput,
  conferenceLinks: ConferenceLinks,
  programLinks: ProgramLinks,
): SeasonEntry[] {
  const abbreviations = new Map(cbbdConferences.map(({ id, abbreviation }) => [id, abbreviation]));
  const rowByProgram = new Map(teams.map((row) => [row.program_id, row]));

  return cbbdTeams
    .map((team) => {
      // linkConferences has checked both; this narrows the types.
      const conference = team.conferenceId === null ? undefined : conferenceLinks.byCbbdId.get(team.conferenceId);
      if (team.conferenceId === null || !conference) {
        throw new RegistryError(`CBBD team ${team.school} has no conference of ours`);
      }
      const program = programLinks.byCbbdId.get(team.id);
      const row = program && rowByProgram.get(program.id);
      const { primary, secondary, swapped } = pickTeamColours(team.primaryColor, team.secondaryColor, {
        primary: row?.primary_color ?? null,
        secondary: row?.secondary_color ?? null,
      });
      return {
        team,
        cbbdConference: abbreviations.get(team.conferenceId) ?? team.conference ?? conference.conference,
        conference,
        program,
        slug: program?.slug ?? predictSlug(team.school),
        row,
        details: { mascot: knownMascot(team) ?? row?.mascot ?? null, primary_color: primary, secondary_color: secondary },
        coloursSwapped: swapped,
      };
    })
    .sort((a, b) => a.team.school.localeCompare(b.team.school, "en"));
}

/** CBBD's mascot; null when it is missing or blank. */
function knownMascot({ mascot }: CbbdTeam): string | null {
  return mascot?.trim() ? mascot : null;
}

/**
 * Every row's program must be linked. In an open season its school would otherwise be added
 * again as a new program, so a row for a school CBBD doesn't list has to go.
 */
function checkAllLinked({ teams, frozen }: SeasonInput, unlinked: RegistryProgram[]): void {
  const playing = new Set(teams.map((team) => team.program_id));
  const missing = unlinked.filter((program) => playing.has(program.id));
  if (missing.length > 0) {
    const orDelete = frozen ? "" : " (or delete this season's row if CBBD doesn't list the school)";
    throw new RegistryError(
      `programs with no CBBD team, add them to pipeline/config/cbbd-links.json${orDelete}: ${namesOf(missing)}`,
    );
  }
}

/** Lists how CBBD differs from a frozen season's rows. A value CBBD lacks is not a difference. */
function compareFrozenSeason(input: SeasonInput, entries: SeasonEntry[], changes: SeasonChanges): void {
  const conferenceById = byId(input.conferences);

  for (const { team, row, conference, cbbdConference } of entries) {
    if (!row) {
      changes.cbbdOnly.push(team.school);
      continue;
    }
    const { name } = row;
    if (name !== team.school) {
      changes.differsFromCbbd.push({ name, field: "name", ours: name, cbbd: team.school });
    }
    const stored = { primary: row.primary_color, secondary: row.secondary_color };
    const colours = placeCbbdColours(team.primaryColor, team.secondaryColor, stored);
    const theirs = {
      mascot: knownMascot(team),
      primary_color: colours.primary,
      secondary_color: colours.secondary,
    };
    for (const field of DETAIL_FIELDS) {
      const ours = row[field];
      const cbbd = theirs[field];
      if (cbbd === null) continue;
      const same = field === "mascot" ? cbbd === ours : cbbd === normaliseColour(ours);
      if (!same) changes.differsFromCbbd.push({ name, field, ours, cbbd });
    }
    if (row.conference_id !== conference.id) {
      const ours = conferenceLabel(conferenceById.get(row.conference_id));
      changes.differsFromCbbd.push({ name, field: "conference", ours, cbbd: cbbdConference });
    }
  }

  for (const { row } of entries) {
    if (!row) continue;
    for (const issue of missingDetails(row, input.placeholderLogos)) {
      changes.needsAttention.push({ school: row.name, issue });
    }
  }

  for (const { name } of rowsNotInCbbd(input.teams, entries)) {
    changes.differsFromCbbd.push({ name, field: "name", ours: name, cbbd: null });
  }
}

/** Fills the plan with one row per CBBD team, leaving out the rows that already match. */
function planOpenSeason(input: SeasonInput, entries: SeasonEntry[], { payload, changes }: SeasonPlan): void {
  checkNewSlugs(input.programs, entries);
  checkKeptNames(input.teams, entries);
  const conferenceById = byId(input.conferences);

  for (const entry of entries) {
    const { team, cbbdConference, conference, program, slug, row, details } = entry;
    const { school } = team;
    const override = input.colourOverrides[slug];
    if (override) changes.colourOverrides.push({ school, ...override });
    const values = {
      name: school,
      ...details,
      ...(override && { primary_color: override.primary, secondary_color: override.secondary }),
      conference_id: conference.id,
      team_logo: row?.team_logo ?? (program && input.latestLogos.get(program.id)) ?? input.logoFile[slug] ?? null,
    };

    if (!program) {
      payload.new_programs.push({ name: school, cbbd_team_id: team.id });
      changes.newPrograms.push({ school, conference: cbbdConference });
    } else {
      if (program.name !== school) payload.program_names.push({ program_id: program.id, name: school });

      // The program's and the row's names are written separately and can each be stale.
      for (const from of new Set([program.name, row?.name ?? school])) {
        if (from !== school) changes.renamed.push({ from, to: school });
      }

      const previous = input.previousConferences.get(program.id);
      if (previous !== undefined && previous !== conferenceLabel(conference)) {
        changes.moved.push({ school, from: previous, to: cbbdConference });
      }
    }

    if (!row) {
      changes.added.push({ school, conference: cbbdConference });
    } else {
      for (const field of DETAIL_FIELDS) {
        if (row[field] !== values[field]) {
          changes.detailChanges.push({ school, field, from: row[field], to: values[field] });
        }
      }
      if (row.team_logo !== values.team_logo) {
        changes.detailChanges.push({ school, field: "team_logo", from: row.team_logo, to: values.team_logo });
      }
      if (row.conference_id !== values.conference_id) {
        const from = conferenceLabel(conferenceById.get(row.conference_id));
        changes.detailChanges.push({ school, field: "conference", from, to: conferenceLabel(conference) });
      }
    }
    if (!row || differs(row, values)) {
      payload.teams.push(program ? { program_id: program.id, ...values } : { cbbd_team_id: team.id, ...values });
    }
    const issues = issuesOf(values, !override && entry.coloursSwapped, input.placeholderLogos);
    for (const issue of issues) changes.needsAttention.push({ school, issue });
  }

  changes.dropped = rowsNotInCbbd(input.teams, entries).map(({ name }) => ({ name }));
  changes.notInCbbd = programsNotInCbbd(input, entries).map(({ name }) => ({ name }));
}

/** The database refuses a new program whose slug is taken; say so before any write. */
function checkNewSlugs(programs: RegistryProgram[], entries: SeasonEntry[]): void {
  const nameBySlug = new Map(programs.map((program) => [program.slug, program.name]));
  for (const { team, program, slug } of entries) {
    if (program) continue;
    const other = nameBySlug.get(slug);
    if (other !== undefined) {
      throw new RegistryError(
        `new program ${team.school} would get the slug "${slug}", which ${other} has; if they are the same school, add it to pipeline/config/cbbd-links.json`,
      );
    }
    nameBySlug.set(slug, team.school);
  }
}

/**
 * The database allows a name once per conference and season, and a row CBBD no longer lists
 * keeps its own. Names passed between CBBD's teams are fine: sync_season_teams handles those.
 */
function checkKeptNames(teams: RegistryTeam[], entries: SeasonEntry[]): void {
  const kept = rowsNotInCbbd(teams, entries);
  for (const { team, conference } of entries) {
    if (kept.some((row) => row.name === team.school && row.conference_id === conference.id)) {
      throw new RegistryError(
        `CBBD team ${team.id} is called ${team.school}, but a row CBBD no longer lists has that name in ${conferenceLabel(conference)}: rename or delete that row first`,
      );
    }
  }
}

/** The slug public.program_slug will give the name. Only a prediction: the database sets it. */
function predictSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

type TeamValues = Omit<SyncSeasonTeamsTeam, "program_id" | "cbbd_team_id">;

function differs(row: RegistryTeam, values: TeamValues): boolean {
  return (
    row.name !== values.name ||
    row.conference_id !== values.conference_id ||
    row.team_logo !== values.team_logo ||
    DETAIL_FIELDS.some((field) => row[field] !== values[field])
  );
}

function issuesOf(
  values: TeamValues,
  coloursSwapped: boolean,
  placeholderLogos: ReadonlySet<string>,
): AttentionIssue[] {
  const issues = missingDetails(values, placeholderLogos);
  const primary = expandHexColour(values.primary_color);
  if (coloursSwapped) issues.push("colours swapped for readability");
  if (primary !== null && isNearWhite(primary)) issues.push("near-white primary colour");
  return issues;
}

/** What the game can't show a team without, and a logo that is still the placeholder. */
function missingDetails(
  { team_logo, primary_color, mascot }: Pick<TeamValues, "team_logo" | "primary_color" | "mascot">,
  placeholderLogos: ReadonlySet<string>,
): AttentionIssue[] {
  const issues: AttentionIssue[] = [];
  if (team_logo === null) issues.push("no logo");
  else if (placeholderLogos.has(team_logo)) issues.push("placeholder logo");
  if (expandHexColour(primary_color) === null) issues.push("no primary colour");
  if (mascot === null) issues.push("no mascot");
  return issues;
}

function rowsNotInCbbd(teams: RegistryTeam[], entries: SeasonEntry[]): RegistryTeam[] {
  const listed = new Set(entries.map((entry) => entry.row?.id));
  return teams.filter((row) => !listed.has(row.id)).sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** Programs that had a team last season and have neither a CBBD team nor a row this season. */
function programsNotInCbbd(
  { programs, teams, previousConferences }: SeasonInput,
  entries: SeasonEntry[],
): RegistryProgram[] {
  const present = new Set([...entries.map((entry) => entry.program?.id), ...teams.map((row) => row.program_id)]);
  return programs
    .filter(({ id }) => previousConferences.has(id) && !present.has(id))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** By id, where a row's id may be null. */
function byId(conferences: RegistryConference[]): Map<string | null, RegistryConference> {
  return new Map(conferences.map((conference) => [conference.id, conference]));
}

/** Our key, or the name of a conference that has none. */
function conferenceLabel(conference: RegistryConference | undefined): string | null {
  return conference?.key ?? conference?.conference ?? null;
}

function namesOf(rows: { name: string }[]): string {
  return rows.map((row) => row.name).join(", ");
}
