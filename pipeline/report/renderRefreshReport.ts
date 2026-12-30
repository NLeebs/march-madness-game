import type { StoredChecks } from "@/models/teamRegistry";
import type { Target } from "@/pipeline/cli/target";
import { checkSections } from "./renderChecks";
import { bullets, callsSection, seasonState, syncSections, type SyncReport } from "./renderSyncReport";

/** How a refresh ended. */
export type Outcome =
  | { kind: "published" | "draft saved" | "held"; snapshotId: string }
  | { kind: "nothing to do" }
  | { kind: "stopped"; problems: string[] }
  | { kind: "dry run"; would: "publish" | "save a draft" | "hold" | "do nothing" }
  | { kind: "dry run"; would: "be refused"; reason: string }
  | {
      kind: "failed";
      message: string;
      /** The writes that went through before it. */
      done: ("season" | "team sync" | "draft")[];
      snapshotId?: string;
    };

interface RefreshReport {
  outcome: Outcome;
  target: Target;
  season: number;
  day: string;
  final: boolean;
  /** Null when the run ended before the checks. */
  checks: StoredChecks | null;
  /** Null when the run ended before the plan. */
  sync: SyncReport | null;
  /** Null when CBBD was never asked. */
  calls: { used: number; remaining: number | null } | null;
}

/** The Markdown report of `stats:refresh`: the outcome first, what to do about it last. */
export function renderRefreshReport(report: RefreshReport): string {
  const { outcome, target, season, day, final, checks, sync, calls } = report;
  const snapshotId = "snapshotId" in outcome ? outcome.snapshotId : undefined;
  return [
    `# Stats refresh ${season}`,
    outcomeText(outcome, checks?.holds ?? []),
    [
      "## Run",
      bullets([
        `Target: ${new URL(target.url).host} (${target.mode})`,
        `Season: ${season}`,
        `Day: ${day}`,
        ...(snapshotId ? [`Snapshot: ${snapshotId}${final ? " (final)" : ""}`] : []),
      ]),
    ].join("\n\n"),
    ...(checks ? checkSections(checks) : []),
    ...(sync ? [`## Team sync (${seasonState(sync)}, ${sync.mode})`, ...syncSections(sync)] : []),
    calls && callsSection(calls),
    nextStep(outcome, target, final),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function outcomeText(outcome: Outcome, holds: string[]): string {
  const withHolds = (text: string, intro: string) =>
    holds.length === 0 ? text : [text, intro, bullets(holds)].join("\n\n");
  switch (outcome.kind) {
    case "published":
      return "**Published.** Every check passed, and the game uses these stats now.";
    case "draft saved":
      return withHolds("**Draft saved**, not published, as asked.", "It would have been held:");
    case "held":
      return withHolds("**Held.** The draft is saved, not published. Players keep the last good stats.", "Why:");
    case "nothing to do":
      return "**Nothing to do.** The live snapshot already has this day and these stats.";
    case "stopped":
      return ["**Stopped.** Nothing was written.", bullets(outcome.problems)].join("\n\n");
    case "dry run": {
      const { would } = outcome;
      const text =
        would === "hold"
          ? "save a draft and hold it"
          : would === "do nothing"
            ? "do nothing: the live snapshot already has this day and these stats"
            : would === "be refused"
              ? `be refused: ${outcome.reason}`
              : would;
      return withHolds(`**Dry run.** Nothing was written. With \`--write\` this run would ${text}.`, "Failed checks:");
    }
    case "failed": {
      const { message, done } = outcome;
      const before =
        done.length === 0
          ? "No earlier write."
          : `Went through before that: ${done.map((part) => `the ${part}`).join(", ")}.`;
      return [`**Failed.** ${message}`, before].join("\n\n");
    }
  }
}

function nextStep(outcome: Outcome, target: Target, final: boolean): string {
  if (outcome.kind === "failed") {
    return outcome.done.includes("draft") && outcome.snapshotId
      ? commandSection("Publish the draft", publishCommand(target, outcome.snapshotId, final))
      : "## Next\n\nRun the same command again: what went through is not repeated.";
  }
  if (outcome.kind === "held") {
    return commandSection("Publish it anyway", publishCommand(target, outcome.snapshotId, final));
  }
  if (outcome.kind === "draft saved") {
    return commandSection("Publish it", publishCommand(target, outcome.snapshotId, final));
  }
  return "";
}

const commandSection = (header: string, command: string) => `## ${header}\n\n    ${command}`;

/** The command that publishes a draft on the same target. */
export function publishCommand(target: Target, snapshotId: string, final: boolean): string {
  const where = target.mode === "local" ? "--local --write" : `--write --confirm-project ${target.projectRef}`;
  return `npm run stats:publish -- --snapshot ${snapshotId} ${final ? "--final " : ""}${where}`;
}
