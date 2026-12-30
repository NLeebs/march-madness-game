// One command from CBBD to the game: teams, stats, checks, draft, published. Dry run unless --write.
// Spec: docs/superpowers/specs/2026-12-29-team-stats-step5-design.md
// Run: npm run stats:refresh -- --season <year> [--day <YYYY-MM-DD>] [--final | --draft-only] [--refresh]
//      [--local] [--write] [--confirm-project <ref>]
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import type { ScoringRules, SnapshotInfo, StoredChecks, TeamStatColumns } from "@/models/teamRegistry";
import {
  checkSnapshot,
  readStoredChecks,
  STAT_NAMES,
  storedChecks,
  type CheckResult,
  type SnapshotSummary,
} from "@/pipeline/checks";
import { draftPayload, ensureLocalReference, liveSnapshot, loadScoringRules } from "@/pipeline/load";
import {
  loadColourOverrides,
  loadLinkFile,
  loadLogoSlugs,
  type ColourOverrides,
  type LinkFile,
} from "@/pipeline/registry";
import { renderRefreshReport, type Outcome, type SyncReport } from "@/pipeline/report";
import type { CbbdClient } from "@/pipeline/sources/cbbd";
import { buildTeamSeasonStats, TransformError, type TeamSeasonStatsEntry } from "@/pipeline/transform";
import { cbbdClient, connect, failureText, loadEnv, runAsScript } from "./runtime";
import { currentSeason, endOfDay, isFinished, lastFinishedDay } from "./seasonDay";
import { callsLeft, hasChanges, readAndPlan, type PlannedSeason, type SyncDeps } from "./syncTeams";
import { parseRefreshArgs, type RefreshOptions, type Target } from "./target";

export interface RefreshDeps {
  registry: SyncDeps["repository"] & Pick<TeamRegistryRepository, "ensureSeason" | "getLatestSchools">;
  snapshots: Pick<TeamStatSnapshotRepository, keyof TeamStatSnapshotRepository>;
  client: Pick<
    CbbdClient,
    "info" | "reserve" | "teams" | "conferences" | "games" | "teamBoxScores" | "billableCalls"
  >;
  linkFile: LinkFile;
  colourOverrides: ColourOverrides;
  logoSlugs: ReadonlySet<string>;
  scoringRules: ScoringRules;
  target: Target;
  now: () => Date;
  print: (text: string) => void;
  /** Adds the rows a fresh local database lacks. Used only for a local target with `--write`. */
  ensureLocalReference?: () => Promise<void>;
}

/** What the report needs, filled in as the run gets there, so that a failure can still tell it. */
interface Progress {
  checks: StoredChecks | null;
  sync: SyncReport | null;
  /** CBBD was asked, so the calls left are worth looking up. */
  asked: boolean;
  /** From here on, an error may leave something written. */
  writing: boolean;
  done: ("season" | "team sync" | "draft")[];
  snapshotId?: string;
}

export interface RefreshResult {
  code: 0 | 1 | 2;
  outcome: Outcome;
  /** The report, as printed. */
  report: string;
}

/** Ends the run before any write. */
class Stop extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join("; "));
    this.name = "Stop";
  }
}

/**
 * Refreshes a season's stats and prints the report, whatever happens. Returns 0 when published,
 * nothing to do, saved as asked, or a dry run that would do one of these; 2 when the draft is (or
 * would be) held; 1 when the run stopped or failed, or a dry run that `--write` would refuse.
 */
export async function runRefresh(options: RefreshOptions, deps: RefreshDeps): Promise<0 | 1 | 2> {
  return (await refreshWithResult(options, deps)).code;
}

/** `runRefresh` for a caller that also needs to know how the run ended. */
export async function refreshWithResult(options: RefreshOptions, deps: RefreshDeps): Promise<RefreshResult> {
  const { target, client, print } = deps;
  const day = options.day ?? lastFinishedDay(deps.now());
  const progress: Progress = { checks: null, sync: null, asked: false, writing: false, done: [] };
  let outcome: Outcome;
  try {
    outcome = await refresh(options, day, deps, progress);
  } catch (error) {
    outcome = outcomeOf(error, progress);
  }
  // Before callsLeft: a hung CBBD connection must not hide a finished write.
  if (progress.snapshotId) {
    const state = outcome.kind === "published" ? "is published" : "is saved as a draft";
    print(`Snapshot ${progress.snapshotId} ${state}. The report follows.\n`);
  }
  const calls = progress.asked ? { used: client.billableCalls(), remaining: await callsLeft(client) } : null;
  const { season, final } = options;
  const report = renderRefreshReport({
    outcome,
    target,
    season,
    day,
    final,
    checks: progress.checks,
    sync: progress.sync,
    calls,
  });
  print(report);
  return { code: exitCode(outcome), outcome, report };
}

function outcomeOf(error: unknown, { writing, done, snapshotId }: Progress): Outcome {
  const message = error instanceof Error ? error.message : String(error);
  if (writing) return { kind: "failed", message, done, snapshotId };
  const problems = error instanceof TransformError || error instanceof Stop ? error.problems : [message];
  return { kind: "stopped", problems };
}

function exitCode(outcome: Outcome): 0 | 1 | 2 {
  if (outcome.kind === "stopped" || outcome.kind === "failed") return 1;
  if (outcome.kind === "dry run" && outcome.would === "be refused") return 1;
  return outcome.kind === "held" || (outcome.kind === "dry run" && outcome.would === "hold") ? 2 : 0;
}

async function refresh(
  options: RefreshOptions,
  day: string,
  deps: RefreshDeps,
  progress: Progress,
): Promise<Outcome> {
  const { season, write, final, draftOnly } = options;
  const { registry, snapshots: repository, client, target } = deps;
  if (!isFinished(day, deps.now())) throw new Stop([`${day} isn't over: it ends at ${endOfDay(day)}`]);
  if (target.mode === "local") await prepareLocal(write, deps, progress);

  const year = await registry.getYear(season);
  const snapshots = year === null ? [] : await repository.listSnapshots(year.id);
  const refusal =
    (year === null ? seasonRefusal(season, target, deps.now()) : null) ??
    writeRefusal(season, day, draftOnly, snapshots);
  if (write && refusal) throw new Stop([refusal]);

  progress.asked = true;
  const planned = await readAndPlan(season, { ...deps, repository: registry });
  const { yearExists, frozen, plan, cbbdTeams } = planned;
  progress.sync = { season, yearExists, frozen, mode: write ? "not written" : "dry run", changes: plan.changes };

  const until = endOfDay(day);
  const games = await client.games(season, until);
  const boxScores = await client.teamBoxScores(season, until);
  const built = buildTeamSeasonStats({ teams: cbbdTeams, games, boxScores, until });

  const last = liveSnapshot(snapshots.filter(({ source }) => source === "cbbd"));
  const previous = last && (await summaryOf(last, repository));
  const schools = new Map(cbbdTeams.map(({ id, school }) => [id, school]));
  const result = checkSnapshot({ built, plan, frozen, final, schools, previous });
  const checks = storedChecks(built, result, schools);
  progress.checks = checks;
  if (result.stops.length > 0) throw new Stop(result.stops);
  // Only a dry run gets here with one: it shows the checks all the same.
  if (refusal) return { kind: "dry run", would: "be refused", reason: refusal };

  const live = liveSnapshot(snapshots);
  const unchanged = !final && last !== null && last.id === live?.id && last.asOf === day;
  if (unchanged && previous && sameStats(built.teams, previous.stats)) {
    return write ? { kind: "nothing to do" } : { kind: "dry run", would: "do nothing" };
  }
  if (!write) return { kind: "dry run", would: plannedEnd(result, draftOnly) };

  progress.writing = true;
  // On every write, so that a season left without its scoring rules gets them.
  const { id: yearId, created } = await registry.ensureSeason(season, deps.scoringRules);
  progress.sync.yearExists = true;
  if (created) progress.done.push("season");
  await writeSync(planned, registry, progress);
  const payload = draftPayload({
    season,
    day,
    checks,
    entries: built.teams,
    // Read again: the sync may have created some of them.
    programs: await registry.getPrograms(),
    teams: await registry.getTeams(yearId),
  });
  const snapshotId = await repository.ingest(payload);
  progress.snapshotId = snapshotId;
  progress.done.push("draft");

  if (draftOnly) return { kind: "draft saved", snapshotId };
  if (result.holds.length > 0) return { kind: "held", snapshotId };
  await repository.publish(snapshotId, final);
  return { kind: "published", snapshotId };
}

/** The one write before the checks: planning needs our conferences and programs. */
async function prepareLocal(write: boolean, deps: RefreshDeps, progress: Progress): Promise<void> {
  if (write) {
    progress.writing = true;
    await deps.ensureLocalReference?.();
    progress.writing = false;
  } else if ((await deps.registry.getConferences()).length === 0) {
    throw new Stop(["the local database is empty: run this command with --write first"]);
  }
}

/** Why `--write` can't create the season: on the hosted project a mistyped one would stay. */
function seasonRefusal(season: number, target: Target, now: Date): string | null {
  const current = currentSeason(now);
  if (target.mode === "local" || season === current) return null;
  return `there is no ${season} season: a run creates only the current one, ${current}. Season N is created from January 1 of N, 10:00 UTC`;
}

/** Why `--write` can't be done for this season, known before any CBBD call; null when it can. */
function writeRefusal(
  season: number,
  day: string,
  draftOnly: boolean,
  snapshots: SnapshotInfo[],
): string | null {
  if (snapshots.some(({ isFinal }) => isFinal)) {
    return `${season} has a final snapshot: its stats don't change any more`;
  }
  const live = liveSnapshot(snapshots);
  // The game uses the last one published, so publishing an older day would bring old stats back.
  if (live && day < live.asOf && !draftOnly) {
    return `the live snapshot is of ${live.asOf}, later than ${day} (--draft-only can still save a draft)`;
  }
  return null;
}

async function writeSync(
  { plan }: PlannedSeason,
  registry: RefreshDeps["registry"],
  progress: Progress,
): Promise<void> {
  if (!progress.sync) return;
  if (!hasChanges(plan.payload)) {
    progress.sync.mode = "nothing to write";
    return;
  }
  progress.sync.result = await registry.syncSeasonTeams(plan.payload);
  progress.sync.mode = "written";
  progress.done.push("team sync");
}

function plannedEnd({ holds }: CheckResult, draftOnly: boolean): "publish" | "save a draft" | "hold" {
  if (draftOnly) return "save a draft";
  return holds.length > 0 ? "hold" : "publish";
}

async function summaryOf(
  snapshot: SnapshotInfo,
  repository: RefreshDeps["snapshots"],
): Promise<SnapshotSummary> {
  return {
    gamesCounted: readStoredChecks(snapshot.checks)?.gamesCounted ?? null,
    stats: await repository.getStatsByCbbdId(snapshot.id),
  };
}

function sameStats(teams: TeamSeasonStatsEntry[], stored: Map<number, TeamStatColumns>): boolean {
  return (
    teams.length === stored.size &&
    teams.every((team) => {
      const before = stored.get(team.cbbdTeamId);
      return before !== undefined && STAT_NAMES.every((stat) => before[stat] === team[stat]);
    })
  );
}

export async function main(argv: string[]): Promise<0 | 1 | 2> {
  const print = (text: string) => console.log(text);
  try {
    loadEnv();
    const options = parseRefreshArgs(argv);
    const client = cbbdClient(options.refresh);
    const { target, supabase } = connect(options, print);
    return await runRefresh(options, {
      registry: new TeamRegistryRepository(supabase),
      snapshots: new TeamStatSnapshotRepository(supabase),
      client,
      linkFile: loadLinkFile(),
      colourOverrides: loadColourOverrides(),
      logoSlugs: loadLogoSlugs(),
      scoringRules: loadScoringRules(),
      target,
      now: () => new Date(),
      print,
      ensureLocalReference: () => ensureLocalReference(target, supabase),
    });
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

runAsScript(import.meta.url, main);
