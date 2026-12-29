/** What an issue is about: a due day (YYYY-MM-DD), the job's own setup, or the off-season check. */
export type ProblemKey = string;
export const SETUP = "setup";
export const CBBD_CHECK = "cbbd-check";

export interface Problem {
  key: ProblemKey;
  /** What is wrong, in one line. */
  summary: string;
  /** What the owner can do. */
  advice: string;
  report: string;
  /** It has lasted long enough to email the owner about. */
  opensNow: boolean;
}

export type RunResult = { kind: "fine"; message: string } | { kind: "problem"; problem: Problem };

export interface OpenIssue {
  number: number;
  /** Null when its text names none. */
  key: ProblemKey | null;
}

export type IssueAction =
  | { kind: "none" }
  | { kind: "open"; body: string }
  | { kind: "update"; body: string; comment: string | null }
  | { kind: "close"; comment: string };

/** GitHub refuses more than 65,536 characters. */
const MAX_BODY = 65_000;

/**
 * What the one issue should become. GitHub emails the owner about a new issue and about a comment,
 * not about a changed text, so an email comes only once per problem.
 */
export function decideIssue(open: OpenIssue | null, result: RunResult, runUrl: string | null): IssueAction {
  if (result.kind === "fine") return open ? { kind: "close", comment: result.message } : { kind: "none" };
  const { problem } = result;
  const isKnown = open !== null && open.key === problem.key;
  if (!isKnown && !problem.opensNow) return { kind: "none" };
  const body = issueBody(problem, runUrl);
  if (!open) return { kind: "open", body };
  return {
    kind: "update",
    body,
    comment: isKnown ? null : `${problem.summary} The text above now describes this.`,
  };
}

function issueBody({ key, summary, advice, report }: Problem, runUrl: string | null): string {
  const head = [
    `<!-- team-stats-job: ${key} -->\n**${summary}**`,
    advice,
    ...(runUrl ? [`[The full report of this run](${runUrl})`] : []),
    "---\n\n",
  ].join("\n\n");
  if (head.length + report.length <= MAX_BODY) return head + report;
  const note = "\n\n(The report was cut here: it is too long for an issue.)";
  return head + report.slice(0, MAX_BODY - head.length - note.length) + note;
}

export function readIssueKey(body: string): ProblemKey | null {
  return /^<!-- team-stats-job: (\S+) -->/.exec(body)?.[1] ?? null;
}

/** Removes the secrets' values: GitHub hides them in logs, not in issues or job summaries. */
export function redact(text: string, secrets: string[]): string {
  return secrets
    .filter(Boolean)
    // Longest first, or a secret inside another would leave the rest of it.
    .sort((a, b) => b.length - a.length)
    .reduce((clean, secret) => clean.replaceAll(secret, "[redacted]"), text);
}
