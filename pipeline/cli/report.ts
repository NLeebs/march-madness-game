// Shows a season's stats snapshots, or one snapshot's report. Reads only.
// Run: npm run stats:report -- (--season <year> | --snapshot <id>) [--local]
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import { renderSnapshot, renderSnapshotList } from "@/pipeline/report";
import { connect, failureText, loadEnv, runAsScript } from "./runtime";
import { parseReportArgs, type ReportOptions } from "./target";

export interface ReportDeps {
  registry: Pick<TeamRegistryRepository, "getYear">;
  snapshots: Pick<TeamStatSnapshotRepository, "listSnapshots" | "getSnapshot">;
  print: (text: string) => void;
}

export async function runReport({ season, snapshot }: ReportOptions, deps: ReportDeps): Promise<0 | 1> {
  try {
    deps.print(season === null ? await snapshotReport(snapshot, deps) : await seasonReport(season, deps));
    return 0;
  } catch (error) {
    deps.print(failureText(error));
    return 1;
  }
}

async function seasonReport(season: number, { registry, snapshots }: ReportDeps): Promise<string> {
  const year = await registry.getYear(season);
  if (!year) throw new Error(`no years row for ${season}`);
  return renderSnapshotList(season, await snapshots.listSnapshots(year.id));
}

async function snapshotReport(id: string | null, { snapshots }: ReportDeps): Promise<string> {
  const snapshot = id === null ? null : await snapshots.getSnapshot(id);
  if (!snapshot) throw new Error(`no snapshot ${id}`);
  return renderSnapshot(snapshot);
}

export async function main(argv: string[]): Promise<0 | 1> {
  const print = (text: string) => console.log(text);
  try {
    loadEnv();
    const options = parseReportArgs(argv);
    const { supabase } = connect({ local: options.local, write: false, confirmProject: null }, print);
    return await runReport(options, {
      registry: new TeamRegistryRepository(supabase),
      snapshots: new TeamStatSnapshotRepository(supabase),
      print,
    });
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

runAsScript(import.meta.url, main);
