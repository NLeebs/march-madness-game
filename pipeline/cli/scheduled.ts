// What the team stats job runs every morning: publishes what is due, reports lasting problems in one
// GitHub issue, and keeps the owner's to-do list in another. Without --write it only shows what it would do.
// Spec: docs/superpowers/specs/2026-12-29-team-stats-step6-design.md
// Run: npm run stats:scheduled -- [--release <snapshot id>] [--write] [--confirm-project <ref>]
import { appendFileSync } from "node:fs";
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import type { School, SnapshotInfo } from "@/models/teamRegistry";
import { loadColourOverrides, loadLinkFile, loadLogoSlugs } from "@/pipeline/registry";
import { loadScoringRules } from "@/pipeline/load";
import {
  CBBD_CHECK,
  decideIssue,
  decideTodo,
  isFirstMorning,
  latestDueDay,
  missingLogos,
  readIssueKey,
  redact,
  selectionSunday,
  SETUP,
  whatIsDue,
  type Due,
  type OpenIssue,
  type RunResult,
} from "@/pipeline/schedule";
import { createGithubClient, type GithubClient } from "@/pipeline/sources/github";
import { sendCheckIn } from "@/pipeline/sources/sentry";
import { checkCbbd } from "./checkCbbd";
import { runPublish } from "./publish";
import { refreshWithResult, type RefreshDeps, type RefreshResult } from "./refresh";
import { cbbdClient, connect, failureText, loadEnv, runAsScript } from "./runtime";
import { parseScheduledArgs, type ScheduledOptions } from "./target";

/** Everything the job does with the database and CBBD. */
export interface Season {
  /** Empty without a years row: the refresh then creates it. */
  snapshotsOf(season: number): Promise<SnapshotInfo[]>;
  getSnapshot(id: string): Promise<SnapshotInfo | null>;
  refresh(run: { season: number; day: string | null; final: boolean; write: boolean }): Promise<RefreshResult>;
  release(run: { snapshot: string; final: boolean; write: boolean }): Promise<{ code: 0 | 1; report: string }>;
  /** Returns the report; throws on a problem. */
  checkCbbd(season: number, day: string): Promise<string>;
  /** Those of the latest season that has teams. */
  schools(): Promise<School[]>;
}

export interface ScheduledDeps {
  now: () => Date;
  /** Throws when a secret is missing: that is a problem to report, not a crash. */
  openSeason: () => Season;
  /** Null only without `--write`. */
  github: GithubClient | null;
  /** Null when Sentry took it, otherwise what went wrong. */
  checkIn: () => Promise<string | null>;
  /** The program slugs that have a logo file. */
  logoSlugs: () => ReadonlySet<string>;
  secrets: string[];
  runUrl: string | null;
  /** Writes to the log and the job summary. */
  print: (text: string) => void;
}

/**
 * Returns 0 when the job did its work or could report why not, so that GitHub's own failure email
 * comes only when nothing else tells the owner: an issue couldn't be read or written, or the
 * draft they asked for wasn't released.
 */
export async function runScheduled(options: ScheduledOptions, deps: ScheduledDeps): Promise<0 | 1> {
  const print = (text: string) => deps.print(redact(text, deps.secrets));
  const clean = { ...deps, print };
  try {
    if (options.release !== null) return await releaseDraft(options.release, options.write, clean);
    return options.write ? await doWhatIsDue(clean) : await showWhatIsDue(clean);
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

async function showWhatIsDue(deps: ScheduledDeps): Promise<0> {
  const run = await work(false, null, deps);
  printResult(run, deps.print);
  if (run.season) {
    const missing = missingLogos(await run.season.schools(), deps.logoSlugs());
    deps.print(
      missing.length > 0
        ? `Schools without a logo: ${missing.map(({ name }) => name).join(", ")}`
        : "Every school has its logo.",
    );
  }
  return 0;
}

async function doWhatIsDue(deps: ScheduledDeps): Promise<0 | 1> {
  const { github, print } = deps;
  if (!github) throw new Error("--write needs a GitHub client");
  let open: OpenIssue | null = null;
  let issueFailed = false;
  try {
    open = await readOpenIssue(github);
  } catch (error) {
    // The stats matter more than the issue: go on, and end red.
    print(failureText(error));
    issueFailed = true;
  }

  const run = await work(true, open, deps);
  printResult(run, print);

  // Without knowing the open issue, this could open a second one.
  if (!issueFailed) {
    try {
      await updateIssue(github, open, run.result, deps);
    } catch (error) {
      print(failureText(error));
      issueFailed = true;
    }
  }
  try {
    await github.keepScheduleOn();
  } catch (error) {
    print(failureText(error));
  }
  let todoFailed = false;
  // Without the database the problem issue tells the owner already.
  if (run.season) {
    try {
      await keepTodo(github, run.season, deps);
    } catch (error) {
      print(failureText(error));
      todoFailed = true;
    }
  }
  if (issueFailed) return 1;
  const notSent = await deps.checkIn();
  if (notSent) print(`No check-in sent to Sentry: ${notSent}`);
  return todoFailed ? 1 : 0;
}

/** Keeps the job's part of the "Admin to-do" issue: which schools still need a logo. */
async function keepTodo(github: GithubClient, season: Season, { logoSlugs, secrets, print }: ScheduledDeps): Promise<void> {
  // Cleaned before the comparison, or a cleaned name would look like a change every morning.
  const schools = (await season.schools()).map((school) => ({ ...school, name: redact(school.name, secrets) }));
  const issue = await github.findTodo();
  const action = decideTodo(issue, schools, logoSlugs());
  if (action.kind === "create") {
    await github.createTodo(redact(action.body, secrets));
    print("Created the to-do issue.");
  } else if (issue && action.kind === "update") {
    if (action.reopen) await github.reopenIssue(issue.number);
    await github.updateIssue(issue.number, redact(action.body, secrets));
    if (action.comment) await github.comment(issue.number, redact(action.comment, secrets));
    print(`Updated the to-do issue ${issue.number}.`);
  } else if (issue && action.kind === "broken") {
    print(`Left the to-do issue ${issue.number} alone: ${action.reason}.`);
  }
}

async function readOpenIssue(github: GithubClient): Promise<OpenIssue | null> {
  const issue = await github.findOpenIssue();
  return issue && { number: issue.number, key: readIssueKey(issue.body) };
}

/** Before the text is cut to length, so that no half of a secret is left at the cut. */
function redactResult(result: RunResult, secrets: string[]): RunResult {
  if (result.kind === "fine") return { ...result, message: redact(result.message, secrets) };
  const { problem } = result;
  return {
    kind: "problem",
    problem: {
      ...problem,
      summary: redact(problem.summary, secrets),
      advice: redact(problem.advice, secrets),
      report: redact(problem.report, secrets),
    },
  };
}

async function updateIssue(
  github: GithubClient,
  open: OpenIssue | null,
  result: RunResult,
  { secrets, runUrl, print }: ScheduledDeps,
): Promise<void> {
  const action = decideIssue(open, redactResult(result, secrets), runUrl);
  if (action.kind === "open") {
    await github.openIssue(action.body);
    print("Opened an issue.");
  } else if (open && action.kind === "update") {
    await github.updateIssue(open.number, action.body);
    if (action.comment) await github.comment(open.number, action.comment);
    print(`Updated issue ${open.number}.`);
  } else if (open && action.kind === "close") {
    await github.comment(open.number, action.comment);
    await github.closeIssue(open.number);
    print(`Closed issue ${open.number}.`);
  }
}

interface Run {
  result: RunResult;
  /** What to show below a fine result; a problem has its own. */
  report?: string;
  /** The opened season; missing when the database can't be read. */
  season?: Season;
}

function printResult({ result, report }: Run, print: (text: string) => void): void {
  const parts =
    result.kind === "fine"
      ? [result.message, report]
      : [`**${result.problem.summary}**`, result.problem.advice, result.problem.report];
  print(parts.filter(Boolean).join("\n\n"));
}

/** Does what is due, or the off-season check, and says how it went. Never throws. */
async function work(write: boolean, open: OpenIssue | null, deps: ScheduledDeps): Promise<Run> {
  const now = deps.now();
  let season: Season;
  let due: Due | null;
  try {
    season = deps.openSeason();
    due = whatIsDue(now, await season.snapshotsOf(latestDueDay(now).season));
  } catch (error) {
    return {
      result: {
        kind: "problem",
        problem: {
          key: SETUP,
          summary: "The team stats job can't tell what is due.",
          advice:
            "It needs the database and the secrets of the GitHub environment `team-stats` (CBBD_API_KEY and " +
            "SUPABASE_SERVICE_ROLE_KEY). If the report names one, fix it there. Otherwise wait: the job tries again tomorrow.",
          report: failureText(error),
          opensNow: true,
        },
      },
    };
  }
  if (due) return { ...(await publishDue(due, season, write, now)), season };
  if (isCheckDay(now, write, open)) return { ...(await offSeasonCheck(now, season)), season };
  return { result: { kind: "fine", message: nothingDue(latestDueDay(now)) }, season };
}

function nothingDue({ season, day, final }: Due): string {
  return `Nothing is due: ${final ? `the final stats of ${season}` : `the stats of ${day}`} are published.`;
}

const statsOf = ({ season, day, final }: Due) => `the stats of ${day}${final ? `, the final ones of ${season}` : ""}`;

async function publishDue(due: Due, season: Season, write: boolean, now: Date): Promise<Run> {
  const stats = statsOf(due);
  const problem = (summary: string, advice: string, report: string): Run => ({
    result: {
      kind: "problem",
      problem: { key: due.day, summary, advice, report, opensNow: !isFirstMorning(due, now) },
    },
  });
  const retry = "The job tries again tomorrow morning and closes this issue once the stats are published.";
  let refreshed: RefreshResult;
  try {
    refreshed = await season.refresh({ ...due, write });
  } catch (error) {
    return problem(`The job crashed on ${stats}.`, retry, failureText(error));
  }
  const { outcome, report } = refreshed;
  switch (outcome.kind) {
    case "published":
      return { result: { kind: "fine", message: `Published ${stats}.` }, report };
    case "held":
      return problem(
        `A check holds ${stats}. Players keep the last good ones.`,
        `${retry} To publish this draft as it is, go to Actions, Team stats, Run workflow, choose ` +
          `*Release a held draft* and give it this snapshot id:\n\n    ${outcome.snapshotId}\n\n` +
          "The id changes every morning: use the one shown here, not one from an email.",
        report,
      );
    case "stopped":
      return problem(
        `The job can't make ${stats}. Nothing was written, and players keep the last good ones.`,
        `${retry} If the report names something to fix, such as a missing colour or link, fix that.`,
        report,
      );
    case "failed":
      return problem(`Publishing ${stats} failed halfway.`, `${retry} What went through isn't repeated.`, report);
    default:
      return { result: { kind: "fine", message: `Due: ${stats}.` }, report };
  }
}

const APRIL = 3;
const DECEMBER = 11;

/** Monthly outside the season, daily while it fails, after a setup problem, and whenever someone only looks. */
function isCheckDay(now: Date, write: boolean, open: OpenIssue | null): boolean {
  if (now.getUTCMonth() < APRIL) return false;
  // A setup problem may have taken over the issue of a failing check, or hidden the check of the 5th.
  return !write || now.getUTCDate() === 5 || open?.key === CBBD_CHECK || open?.key === SETUP;
}

async function offSeasonCheck(now: Date, season: Season): Promise<Run> {
  const { season: year } = latestDueDay(now);
  const problem = (report: string): Run => ({
    result: {
      kind: "problem",
      problem: {
        key: CBBD_CHECK,
        summary: "The off-season check of the CBBD data failed. No published stats are affected.",
        advice:
          "The job checks again every morning and closes this issue once it passes. If it lasts, CBBD's API has " +
          "probably changed, or a new school lacks a colour: fix what the report names before January 1.",
        report,
        opensNow: true,
      },
    },
  });
  const fine = (message: string, report: string): Run => ({ result: { kind: "fine", message }, report });
  try {
    if (now.getUTCMonth() !== DECEMBER) {
      const report = await season.checkCbbd(year, selectionSunday(year));
      return fine(`Nothing is due, and CBBD's data still gives the stats of ${year}.`, report);
    }
    const { outcome, report } = await season.refresh({ season: year + 1, day: null, final: false, write: false });
    // Holds are expected this early, and so is a season that can't be created yet.
    if (outcome.kind === "stopped") return problem(report);
    return fine(`Nothing is due, and nothing would stop ${year + 1}.`, report);
  } catch (error) {
    return problem(failureText(error));
  }
}

/** The *Release a held draft* button: `stats:publish` with all its refusals. */
async function releaseDraft(id: string, write: boolean, deps: ScheduledDeps): Promise<0 | 1> {
  const { github, print } = deps;
  const season = deps.openSeason();
  const draft = await season.getSnapshot(id);
  if (!draft) {
    print(`Failed: no snapshot ${id}. Every morning's retry replaces the draft: use the id the issue shows now.`);
    return 1;
  }
  const { code, report } = await season.release({
    snapshot: id,
    final: draft.asOf >= selectionSunday(draft.year),
    write,
  });
  print(report);
  if (code !== 0) return 1;
  if (!write || !github) return 0;

  const now = deps.now();
  const due = whatIsDue(now, await season.snapshotsOf(latestDueDay(now).season));
  if (due) {
    print(`Still due: ${statsOf(due)}.`);
    return 0;
  }
  const message = `Released the draft of ${draft.asOf} by hand. ${nothingDue(latestDueDay(now))}`;
  await updateIssue(github, await readOpenIssue(github), { kind: "fine", message }, deps);
  return 0;
}

/** The job's view of one database, on step 5's commands. */
export function createSeason(deps: Omit<RefreshDeps, "print">): Season {
  const { registry, snapshots, client, target } = deps;
  const targetOptions = { local: target.mode === "local", confirmProject: target.projectRef };
  return {
    async snapshotsOf(season) {
      const year = await registry.getYear(season);
      return year ? snapshots.listSnapshots(year.id) : [];
    },
    getSnapshot: (id) => snapshots.getSnapshot(id),
    refresh: (run) =>
      refreshWithResult(
        { ...run, ...targetOptions, draftOnly: false, refresh: false },
        // The result has the report.
        { ...deps, print: () => {} },
      ),
    async release(run) {
      const printed: string[] = [];
      const print = (text: string) => void printed.push(text);
      const code = await runPublish({ ...run, ...targetOptions }, { snapshots, target, print });
      return { code, report: printed.join("\n") };
    },
    checkCbbd: (season, day) => checkCbbd(client, season, day),
    schools: () => registry.getLatestSchools(),
  };
}

export async function main(argv: string[]): Promise<0 | 1> {
  loadEnv();
  const { env } = process;
  // Trimmed: a key pasted with a line break is sent, and quoted in errors, without it.
  const secrets = [env.CBBD_API_KEY, env.SUPABASE_SERVICE_ROLE_KEY, env.GITHUB_TOKEN].map((value) => value?.trim() ?? "");
  const print = (text: string) => {
    const clean = redact(text, secrets);
    console.log(clean);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${clean}\n\n`);
  };
  try {
    const options = parseScheduledArgs(argv);
    return await runScheduled(options, {
      now: () => new Date(),
      openSeason: () => {
        const client = cbbdClient(false);
        const { target, supabase } = connect(options, print);
        return createSeason({
          registry: new TeamRegistryRepository(supabase),
          snapshots: new TeamStatSnapshotRepository(supabase),
          client,
          linkFile: loadLinkFile(),
          colourOverrides: loadColourOverrides(),
          logoSlugs: loadLogoSlugs(),
          scoringRules: loadScoringRules(),
          target,
          now: () => new Date(),
        });
      },
      github: options.write ? githubClient(env) : null,
      checkIn: () => sendCheckIn(env.SENTRY_DSN),
      logoSlugs: () => loadLogoSlugs(),
      secrets,
      runUrl: runUrlOf(env),
      print,
    });
  } catch (error) {
    print(failureText(error));
    return 1;
  }
}

function githubClient({ GITHUB_TOKEN: token, GITHUB_REPOSITORY: repository }: NodeJS.ProcessEnv): GithubClient {
  if (!token || !repository) {
    throw new Error("--write needs GITHUB_TOKEN and GITHUB_REPOSITORY, which GitHub Actions sets");
  }
  return createGithubClient({ token, repository });
}

function runUrlOf({ GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: id }: NodeJS.ProcessEnv) {
  return server && repository && id ? `${server}/${repository}/actions/runs/${id}` : null;
}

runAsScript(import.meta.url, main);
