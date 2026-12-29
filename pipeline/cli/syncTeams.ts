// Keeps a season's teams and conferences in step with CBBD. Dry run unless --write.
// Spec: docs/superpowers/specs/2026-12-22-team-stats-step2-design.md
// Run: npm run stats:sync-teams -- --season <year> [--local] [--write] [--refresh] [--confirm-project <ref>]
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import type { SyncSeasonTeamsPayload, SyncSeasonTeamsResult } from "@/models/teamRegistry";
import {
  loadColourOverrides,
  loadLinkFile,
  loadLogoFile,
  placeholderLogos,
  planSeason,
  type ColourOverrides,
  type LinkFile,
  type LogoFile,
  type SeasonPlan,
} from "@/pipeline/registry";
import { renderSyncReport } from "@/pipeline/report";
import type { CbbdClient, CbbdTeam } from "@/pipeline/sources/cbbd";
import { cbbdClient, connect, failureText, loadEnv, runAsScript } from "./runtime";
import { parseArgs, type SyncOptions } from "./target";

type SyncClient = Pick<CbbdClient, "info" | "reserve" | "teams" | "conferences" | "billableCalls">;

export interface SyncDeps {
  repository: Pick<
    TeamRegistryRepository,
    | "getYear"
    | "hasPublishedSnapshot"
    | "getPrograms"
    | "getConferences"
    | "getTeams"
    | "getPreviousSeason"
    | "syncSeasonTeams"
  >;
  client: SyncClient;
  linkFile: LinkFile;
  colourOverrides: ColourOverrides;
  logoFile: LogoFile;
  placeholderLogos: ReadonlySet<string>;
  print: (text: string) => void;
}

/** Plans the season's sync, writes it with `write`, and prints the report. Returns the exit code. */
export async function runSync(options: SyncOptions, deps: SyncDeps): Promise<0 | 1> {
  try {
    return await sync(options, deps);
  } catch (error) {
    deps.print(failureText(error));
    return 1;
  }
}

/** Everything `stats:sync-teams` and `stats:refresh` need to know about a season's teams. */
export interface PlannedSeason {
  yearExists: boolean;
  /** The season has a published snapshot, so only links may be written. */
  frozen: boolean;
  plan: SeasonPlan;
  cbbdTeams: CbbdTeam[];
}

/** Reads our side, fetches CBBD's teams and conferences, and plans the sync. Writes nothing. */
export async function readAndPlan(season: number, deps: Omit<SyncDeps, "print">): Promise<PlannedSeason> {
  const { repository, client, linkFile, colourOverrides, logoFile, placeholderLogos } = deps;
  const year = await repository.getYear(season);
  const yearExists = year !== null;
  const frozen = year !== null && (await repository.hasPublishedSnapshot(year.id));
  const programs = await repository.getPrograms();
  const conferences = await repository.getConferences();
  const teams = year === null ? [] : await repository.getTeams(year.id);
  const previous = await repository.getPreviousSeason(season);

  await client.reserve([{ endpoint: "teams", season }, { endpoint: "conferences" }]);
  const cbbdTeams = await client.teams(season);
  const plan = planSeason({
    season,
    yearExists,
    frozen,
    programs,
    conferences,
    teams,
    latestLogos: previous.logos,
    previousConferences: previous.conferences,
    cbbdTeams,
    cbbdConferences: await client.conferences(),
    linkFile,
    colourOverrides,
    logoFile,
    placeholderLogos,
  });
  return { yearExists, frozen, plan, cbbdTeams };
}

async function sync({ season, write }: SyncOptions, deps: SyncDeps): Promise<0 | 1> {
  const { repository, client, print } = deps;
  const { yearExists, frozen, plan } = await readAndPlan(season, deps);
  const { payload, changes } = plan;

  let mode: "dry run" | "written" | "nothing to write" = "dry run";
  let result: SyncSeasonTeamsResult | undefined;
  if (write && yearExists) {
    mode = "nothing to write";
    if (hasChanges(payload)) {
      result = await repository.syncSeasonTeams(payload);
      mode = "written";
      // Before callsLeft: a hung CBBD connection must not hide a finished write.
      print(`The write to ${season} went through. The report follows.\n`);
    }
  }

  const calls = { used: client.billableCalls(), remaining: await callsLeft(client) };
  print(renderSyncReport({ season, frozen, yearExists, mode, changes, result, calls }));
  if (write && !yearExists) {
    print(`refused: no years row for ${season}`);
    return 1;
  }
  return 0;
}

export function hasChanges({ conference_links, program_links, new_programs, program_names, teams }: SyncSeasonTeamsPayload) {
  return [conference_links, program_links, new_programs, program_names, teams].some((list) => list.length > 0);
}

/** Null when the lookup fails: by now a write is done and must not look failed. */
export async function callsLeft(client: Pick<CbbdClient, "info">): Promise<number | null> {
  try {
    return (await client.info()).remainingCalls;
  } catch {
    return null;
  }
}

export async function main(argv: string[]): Promise<0 | 1> {
  const print = (text: string) => console.log(text);
  try {
    loadEnv();
    const options = parseArgs(argv);
    // Before the target: without a key there is nothing to run.
    const client = cbbdClient(options.refresh);
    const { supabase } = connect(options, print);
    const logoFile = loadLogoFile();
    return await runSync(options, {
      repository: new TeamRegistryRepository(supabase),
      client,
      linkFile: loadLinkFile(),
      colourOverrides: loadColourOverrides(),
      logoFile,
      placeholderLogos: placeholderLogos(logoFile),
      print,
    });
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

runAsScript(import.meta.url, main);
