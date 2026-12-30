import type { SyncSeasonTeamsResult } from "@/models/teamRegistry";
import type { SeasonChanges } from "@/pipeline/registry";

export interface SyncReport {
  season: number;
  frozen: boolean;
  yearExists: boolean;
  /**
   * "nothing to write": run with `--write`, but the season already matched. "not written": a
   * refresh with `--write` that ended before the sync, or in it.
   */
  mode: "dry run" | "written" | "nothing to write" | "not written";
  changes: SeasonChanges;
  /** What the write returned. */
  result?: SyncSeasonTeamsResult;
  calls?: { used: number; remaining: number | null };
}

/** The Markdown report of a team sync, read before deciding to run it with `--write`. */
export function renderSyncReport(report: SyncReport): string {
  const { season, mode, calls } = report;
  return [`# Team sync ${season} (${seasonState(report)}, ${mode})`, ...syncSections(report), calls && callsSection(calls)]
    .filter(Boolean)
    .join("\n\n");
}

export function seasonState({ yearExists, frozen }: SyncReport): string {
  return !yearExists ? "no years row yet" : frozen ? "frozen" : "open";
}

export function callsSection({ used, remaining }: { used: number; remaining: number | null }): string {
  return `## API calls\n\nused this run: ${used}, left this month: ${remaining ?? "unknown"}`;
}

/** The sync report without its title and API calls, also a part of the refresh report. */
export function syncSections({ season, frozen, yearExists, changes, result }: SyncReport): string[] {
  return [
    summary(changes),
    yearExists ? "" : `There is no ${season} season yet: \`stats:refresh --write\` creates it once it is the current one.`,
    section("Links", linkCounts(changes)),
    section("New programs", changes.newPrograms.map(schoolInConference)),
    section("Teams added", changes.added.map(schoolInConference)),
    section(
      "Dropped by CBBD",
      changes.dropped.map(({ name }) => name),
      "Their rows are kept.",
    ),
    section(
      "In last season, not in CBBD this season",
      changes.notInCbbd.map(({ name }) => name),
    ),
    section(
      "Moved conference",
      changes.moved.map(({ school, from, to }) => `${school}: ${from} -> ${to}`),
      "Moves since last season. This is not the list of writes: the conference changes this run writes are under Teams added and Detail changes.",
    ),
    section(
      "Renamed",
      changes.renamed.map(({ from, to }) => `${from} -> ${to}`),
    ),
    frozen
      ? section(`Differs from CBBD (not changed: ${season} is frozen)`, differences(changes))
      : section(
          "Detail changes",
          changes.detailChanges.map(
            ({ school, field, from, to }) => `${school}: ${field} ${orNone(from)} -> ${orNone(to)}`,
          ),
        ),
    section(
      "Needs attention before a snapshot",
      changes.needsAttention.map(({ school, issue }) => `${school}: ${issue}`),
    ),
    section(
      "Colours (ours kept)",
      changes.colourOverrides.map(({ school, primary, secondary }) => `${school}: ${primary}, ${secondary}`),
    ),
    section(
      "Conference names (ours kept)",
      changes.conferenceNames.map(({ key, ours, cbbd }) => `${key}: ours ${ours}, CBBD ${cbbd}`),
    ),
    result ? section("Written", writtenCounts(result)) : "",
  ].filter(Boolean);
}

export const bullets = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** A header and a list, or nothing when the list is empty. */
export function section(header: string, items: string[], note?: string): string {
  if (items.length === 0) return "";
  return [`## ${header}`, note, bullets(items)].filter(Boolean).join("\n\n");
}

/** Counts what a write would change. `moved` and `notInCbbd` are left out: they aren't lists of writes. */
function summary(changes: SeasonChanges): string {
  const counts = [
    count(changes.conferenceLinks, "conference link"),
    count(changes.programLinks, "program link"),
    count(changes.newPrograms.length, "new program"),
    count(changes.added.length, "team added", "teams added"),
    count(changes.renamed.length, "rename"),
    count(changes.detailChanges.length, "detail change"),
  ].filter(Boolean);
  return `Planned changes: ${counts.join(", ") || "none"}.`;
}

function count(total: number, one: string, many = `${one}s`): string {
  return total === 0 ? "" : `${total} ${total === 1 ? one : many}`;
}

function linkCounts({ conferenceLinks, programLinks }: SeasonChanges): string[] {
  const items: string[] = [];
  if (conferenceLinks > 0) items.push(`Conference links: ${conferenceLinks}`);
  if (programLinks > 0) items.push(`Program links: ${programLinks}`);
  return items;
}

function schoolInConference({ school, conference }: { school: string; conference: string }): string {
  return `${school} (${conference})`;
}

/** A frozen season's differences, including the teams only one side has. */
function differences({ differsFromCbbd, cbbdOnly }: SeasonChanges): string[] {
  return [
    ...differsFromCbbd.map(({ name, field, ours, cbbd }) =>
      field === "name" && cbbd === null
        ? `${name}: CBBD doesn't list this team this season`
        : `${name}: ${field}: ours ${orNone(ours)}, CBBD ${orNone(cbbd)}`,
    ),
    ...cbbdOnly.map((school) => `${school}: CBBD lists this team, we have no row for it this season`),
  ];
}

function writtenCounts(result: SyncSeasonTeamsResult): string[] {
  return [
    `Conferences linked: ${result.conferences_linked}`,
    `Programs linked: ${result.programs_linked}`,
    `Programs created: ${result.programs_created}`,
    `Programs renamed: ${result.programs_renamed}`,
    `Teams inserted: ${result.teams_inserted}`,
    `Teams updated: ${result.teams_updated}`,
  ];
}

function orNone(value: string | null): string {
  return value ?? "none";
}
