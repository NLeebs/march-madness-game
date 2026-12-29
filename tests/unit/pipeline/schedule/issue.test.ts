// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  decideIssue,
  readIssueKey,
  redact,
  type OpenIssue,
  type Problem,
  type RunResult,
} from "@/pipeline/schedule";

const RUN_URL = "https://github.com/o/r/actions/runs/1";
const FINE: RunResult = { kind: "fine", message: "Published the stats of 2027-01-03." };

function problem(overrides: Partial<Problem> = {}): RunResult {
  return {
    kind: "problem",
    problem: {
      key: "2027-01-03",
      summary: "The stats of 2027-01-03 are held.",
      advice: "Wait, or release the draft.",
      report: "# Stats refresh 2027",
      opensNow: true,
      ...overrides,
    },
  };
}
const SAME: OpenIssue = { number: 7, key: "2027-01-03" };
const OTHER: OpenIssue = { number: 7, key: "2026-12-31" };
const UNREADABLE: OpenIssue = { number: 7, key: null };

function bodyOf(result: RunResult, runUrl: string | null = RUN_URL): string {
  const action = decideIssue(null, result, runUrl);
  if (action.kind !== "open") throw new Error(`expected an open, got ${action.kind}`);
  return action.body;
}

describe("decideIssue", () => {
  it("does nothing when all is fine and no issue is open", () => {
    expect(decideIssue(null, FINE, RUN_URL)).toEqual({ kind: "none" });
  });

  it.each([SAME, OTHER, UNREADABLE])("closes any open issue when all is fine: %j", (open) => {
    expect(decideIssue(open, FINE, RUN_URL)).toEqual({ kind: "close", comment: FINE.message });
  });

  it("opens one only for a problem that is due for it", () => {
    expect(decideIssue(null, problem({ opensNow: false }), RUN_URL)).toEqual({ kind: "none" });
    expect(decideIssue(null, problem(), RUN_URL).kind).toBe("open");
  });

  it.each([true, false])("rewrites the issue about the same problem without a comment (opensNow %s)", (opensNow) => {
    expect(decideIssue(SAME, problem({ opensNow }), RUN_URL)).toEqual({
      kind: "update",
      body: bodyOf(problem()),
      comment: null,
    });
  });

  it.each([OTHER, UNREADABLE])("leaves an issue about something else until this problem is due: %j", (open) => {
    expect(decideIssue(open, problem({ opensNow: false }), RUN_URL)).toEqual({ kind: "none" });
  });

  it.each([OTHER, UNREADABLE])("then takes that issue over, with a comment: %j", (open) => {
    expect(decideIssue(open, problem(), RUN_URL)).toEqual({
      kind: "update",
      body: bodyOf(problem()),
      comment: expect.stringContaining("The stats of 2027-01-03 are held."),
    });
  });
});

describe("the issue's text", () => {
  it("starts with a hidden key that can be read back", () => {
    const body = bodyOf(problem());
    expect(body.split("\n")[0]).toBe("<!-- team-stats-job: 2027-01-03 -->");
    expect(readIssueKey(body)).toBe("2027-01-03");
    // GitHub stores what is edited in the browser with CRLF.
    expect(readIssueKey(body.replaceAll("\n", "\r\n"))).toBe("2027-01-03");
    expect(readIssueKey(bodyOf(problem({ key: "cbbd-check" })))).toBe("cbbd-check");
  });

  it.each(["", "Something else", "see <!-- team-stats-job: 2027-01-03 -->"])("has no key in %j", (body) => {
    expect(readIssueKey(body)).toBeNull();
  });

  it("holds the summary, the advice, the link and the report, in that order", () => {
    const body = bodyOf(problem());
    const places = ["are held.", "Wait, or release", RUN_URL, "# Stats refresh 2027"].map((text) => body.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("does without a link when the run has none", () => {
    expect(bodyOf(problem(), null)).not.toContain("null");
  });

  it("cuts a report that is too long for GitHub and says so", () => {
    const body = bodyOf(problem({ report: "x".repeat(100_000) }));
    expect(body.length).toBeLessThanOrEqual(65_000);
    expect(body).toContain(RUN_URL);
    expect(body).toMatch(/cut/);
    expect(bodyOf(problem())).not.toMatch(/cut/);
  });
});

describe("redact", () => {
  it("removes every occurrence, also inside longer text", () => {
    expect(redact("bad key abc123def in url?k=abc123def.", ["abc123def"])).toBe(
      "bad key [redacted] in url?k=[redacted].",
    );
  });

  it("ignores empty secrets", () => {
    expect(redact("text", [""])).toBe("text");
  });

  it("leaves nothing of a secret that contains another", () => {
    expect(redact("key abc123def", ["abc", "abc123def"])).toBe("key [redacted]");
  });
});
