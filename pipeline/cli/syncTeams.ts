// Keeps a season's teams and conferences in step with CBBD. Dry run unless --write.
// Spec: docs/superpowers/specs/2026-12-22-team-stats-step2-design.md
// Run: npm run stats:sync-teams -- --season <year> [--local] [--write] [--refresh] [--confirm-project <ref>]
import { execSync } from "node:child_process";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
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
} from "@/pipeline/registry";
import { renderSyncReport } from "@/pipeline/report";
import { createCbbdClient, type CbbdClient } from "@/pipeline/sources/cbbd";
import type { Database } from "@/types/database";
import { parseArgs, parseStatusEnv, resolveTarget, type SyncOptions } from "./target";

const CACHE_DIR = ".cache/cbbd";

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

async function sync({ season, write }: SyncOptions, deps: SyncDeps): Promise<0 | 1> {
  const { repository, client, linkFile, colourOverrides, logoFile, placeholderLogos, print } = deps;
  const year = await repository.getYear(season);
  const yearExists = year !== null;
  const frozen = year !== null && (await repository.hasPublishedSnapshot(year.id));
  const programs = await repository.getPrograms();
  const conferences = await repository.getConferences();
  const teams = year === null ? [] : await repository.getTeams(year.id);
  const previous = await repository.getPreviousSeason(season);

  await client.reserve([{ endpoint: "teams", season }, { endpoint: "conferences" }]);
  const { payload, changes } = planSeason({
    season,
    yearExists,
    frozen,
    programs,
    conferences,
    teams,
    latestLogos: previous.logos,
    previousConferences: previous.conferences,
    cbbdTeams: await client.teams(season),
    cbbdConferences: await client.conferences(),
    linkFile,
    colourOverrides,
    logoFile,
    placeholderLogos,
  });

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

function hasChanges({ conference_links, program_links, new_programs, program_names, teams }: SyncSeasonTeamsPayload) {
  return [conference_links, program_links, new_programs, program_names, teams].some((list) => list.length > 0);
}

/** Null when the lookup fails: by now a write is done and must not look failed. */
async function callsLeft(client: SyncClient): Promise<number | null> {
  try {
    return (await client.info()).remainingCalls;
  } catch {
    return null;
  }
}

function failureText(error: unknown): string {
  return `Failed: ${error instanceof Error ? error.message : String(error)}`;
}

/** The local stack's credentials. The command inherits the env, so SUPABASE_WORKDIR picks the stack. */
function localStatus(): Record<string, string> {
  try {
    return parseStatusEnv(
      execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
    );
  } catch {
    // resolveTarget then says how to start the stack.
    return {};
  }
}

export async function main(argv: string[]): Promise<0 | 1> {
  const print = (text: string) => console.log(text);
  try {
    config({ path: ".env", quiet: true });
    config({ path: ".env.local", override: true, quiet: true });

    const options = parseArgs(argv);
    const apiKey = process.env.CBBD_API_KEY;
    if (!apiKey) throw new Error("CBBD_API_KEY is not set (add it to .env.local)");
    const target = resolveTarget(options, process.env, localStatus);
    print(`target: ${new URL(target.url).host} (${target.mode})\n`);

    const supabase = createClient<Database>(target.url, target.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const logoFile = loadLogoFile();
    return await runSync(options, {
      repository: new TeamRegistryRepository(supabase),
      client: createCbbdClient({
        apiKey,
        cacheDir: CACHE_DIR,
        refresh: options.refresh,
        warn: (message) => console.warn(message),
      }),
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

// Only when run as a script, not when a test imports it. relative() ignores case on Windows.
if (process.argv[1] && relative(process.argv[1], fileURLToPath(import.meta.url)) === "") {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
