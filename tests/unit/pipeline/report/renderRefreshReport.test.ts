import { describe, expect, it } from "vitest";
import type { Target } from "@/pipeline/cli/target";
import { publishCommand, renderRefreshReport, type Outcome, type SyncReport } from "@/pipeline/report";
import { buildSeasonChanges, buildStoredChecks } from "@/tests/factories";

const HOSTED: Target = {
  mode: "hosted",
  url: "https://abcdefghij.supabase.co",
  serviceKey: "secret-key",
  projectRef: "abcdefghij",
};
const LOCAL: Target = { mode: "local", url: "http://127.0.0.1:54321", serviceKey: "secret-key", projectRef: null };
const COMMAND = "npm run stats:publish -- --snapshot s1 --write --confirm-project abcdefghij";

const sync = (overrides: Partial<SyncReport> = {}): SyncReport => ({
  season: 2027,
  frozen: false,
  yearExists: true,
  mode: "written",
  changes: buildSeasonChanges(),
  ...overrides,
});

type Input = Parameters<typeof renderRefreshReport>[0];

function render(outcome: Outcome, overrides: Partial<Input> = {}): string {
  const report = renderRefreshReport({
    outcome,
    target: HOSTED,
    season: 2027,
    day: "2027-01-03",
    final: false,
    checks: buildStoredChecks(),
    sync: sync(),
    calls: { used: 12, remaining: 980 },
    ...overrides,
  });
  expect(report).not.toContain("secret-key");
  return report;
}

const headers = (report: string) => report.split("\n").filter((line) => line.startsWith("#"));
const firstLine = (report: string) => report.split("\n")[2];

const HELD = buildStoredChecks({
  holds: ["games are missing: 2 of 100", "Birch has 4 games that count, fewer than 5"],
  lines: [
    { name: "Games counted", passed: true, detail: "98" },
    { name: "Missing games", passed: false, detail: "2 of 100 (2.0%)" },
  ],
});

describe("renderRefreshReport", () => {
  it("keeps the spec's order", () => {
    const checks = buildStoredChecks({ biggestChanges: [{ school: "Alder", stat: "rpi_rank", from: 1, to: 80 }] });
    const report = render({ kind: "held", snapshotId: "s1" }, { checks });

    expect(headers(report)).toEqual([
      "# Stats refresh 2027",
      "## Run",
      "## Checks",
      "## Missing games",
      "## Biggest changes since the last snapshot",
      "## Team sync (open, written)",
      "## API calls",
      "## Publish it anyway",
    ]);
  });

  it.each<[Outcome, RegExp]>([
    [{ kind: "published", snapshotId: "s1" }, /^\*\*Published\.\*\*/],
    [{ kind: "draft saved", snapshotId: "s1" }, /^\*\*Draft saved\*\*, not published, as asked\./],
    [{ kind: "held", snapshotId: "s1" }, /^\*\*Held\.\*\* The draft is saved, not published\./],
    [{ kind: "nothing to do" }, /^\*\*Nothing to do\.\*\*/],
    [{ kind: "stopped", problems: ["Elm: no primary colour"] }, /^\*\*Stopped\.\*\* Nothing was written\./],
    [{ kind: "dry run", would: "publish" }, /^\*\*Dry run\.\*\*.*publish/],
    [{ kind: "dry run", would: "save a draft" }, /^\*\*Dry run\.\*\*.*save a draft/],
    [{ kind: "dry run", would: "hold" }, /^\*\*Dry run\.\*\*.*hold/],
    [{ kind: "dry run", would: "do nothing" }, /^\*\*Dry run\.\*\*.*nothing/],
    [{ kind: "failed", message: "boom", done: [] }, /^\*\*Failed\.\*\* boom/],
  ])("starts with the outcome: %j", (outcome, line) => {
    expect(firstLine(render(outcome))).toMatch(line);
  });

  it("says where it ran, for what, and which snapshot it made", () => {
    const report = render({ kind: "published", snapshotId: "s1" }, { final: true });

    expect(report).toContain("- Target: abcdefghij.supabase.co (hosted)");
    expect(report).toContain("- Season: 2027");
    expect(report).toContain("- Day: 2027-01-03");
    expect(report).toContain("- Snapshot: s1 (final)");
    expect(render({ kind: "dry run", would: "publish" })).not.toContain("- Snapshot:");
  });

  it("gives every reason of a held draft, and ends with the command that publishes it", () => {
    const report = render({ kind: "held", snapshotId: "s1" }, { checks: HELD });

    for (const reason of HELD.holds) expect(report).toContain(`- ${reason}`);
    expect(report).toContain("- failed: Missing games: 2 of 100 (2.0%)");
    expect(report).toContain("- passed: Games counted: 98");
    expect(report.trimEnd().split("\n").slice(-1)).toEqual([`    ${COMMAND}`]);
  });

  it.each<[Outcome]>([[{ kind: "draft saved", snapshotId: "s1" }], [{ kind: "dry run", would: "hold" }]])(
    "gives the reasons for %j too",
    (outcome) => {
      expect(render(outcome, { checks: HELD })).toContain(`- ${HELD.holds[0]}`);
    },
  );

  it("lists every problem that stopped the run", () => {
    const report = render({ kind: "stopped", problems: ["Elm: no primary colour", "Oak: no mascot"] }, { checks: null, sync: null });

    expect(report).toContain("- Elm: no primary colour\n- Oak: no mascot");
    expect(headers(report)).toEqual(["# Stats refresh 2027", "## Run", "## API calls"]);
  });

  it("says after a failed draft that the team sync went through, and to run again", () => {
    const report = render({ kind: "failed", message: "Failed to save the snapshot: boom", done: ["team sync"] });

    expect(report).toContain("Went through before that: the team sync.");
    expect(report).toContain("Run the same command again");
    expect(report).not.toContain("stats:publish --");
  });

  it("gives the publish command after a failed publish", () => {
    const report = render({ kind: "failed", message: "boom", done: ["team sync", "draft"], snapshotId: "s1" });

    expect(report).toContain("Went through before that: the team sync, the draft.");
    expect(report.trimEnd().endsWith(COMMAND)).toBe(true);
  });

  it("doesn't claim that a first write that failed changed nothing", () => {
    const report = render({ kind: "failed", message: "boom (the write may have gone through; x)", done: [] });

    expect(report).toContain("No earlier write.");
    expect(report).not.toMatch(/nothing was written/i);
  });

  it("lists the games left out and those not final, or none", () => {
    const checks = buildStoredChecks({
      leftOut: [{ game: 7, teams: "Birch at Alder", date: "2027-01-01", reason: "no box score yet" }],
      gamesNotFinal: 2,
      rowsWithoutPossessions: 3,
    });
    const report = render({ kind: "published", snapshotId: "s1" }, { checks });

    expect(report).toContain("- 2027-01-01 Birch at Alder: no box score yet (game 7)");
    expect(report).toContain("- 2 more should have started, but CBBD doesn't list them as final");
    expect(report).toContain("Box scores without possessions: 3.");
    expect(render({ kind: "published", snapshotId: "s1" })).toContain("## Missing games\n\nnone");
  });

  it("shows the biggest changes", () => {
    const checks = buildStoredChecks({
      biggestChanges: [
        { school: "Alder", stat: "two_point_pct", from: 0.51, to: 0.52 },
        { school: "Birch", stat: "possessions", from: 70, to: 68.5 },
        { school: "Cedar", stat: "rpi_rank", from: 10, to: 89 },
      ],
    });
    const report = render({ kind: "published", snapshotId: "s1" }, { checks });

    expect(report).toContain("- Alder: two_point_pct 0.510 -> 0.520");
    expect(report).toContain("- Birch: possessions 70.0 -> 68.5");
    expect(report).toContain("- Cedar: rpi_rank 10 -> 89");
  });

  it("includes the team sync's own sections, with teams without a logo file", () => {
    const changes = buildSeasonChanges({
      newPrograms: [{ school: "Le Moyne", conference: "NEC" }],
      needsAttention: [{ school: "Le Moyne", issue: "no logo file" }],
    });
    const report = render({ kind: "published", snapshotId: "s1" }, { sync: sync({ changes }) });

    expect(report).toContain("Planned changes: 1 new program.");
    expect(report).toContain("- Le Moyne (NEC)");
    expect(report).toContain("- Le Moyne: no logo file");
    expect(report).not.toContain("# Team sync 2027");
  });

  it("says when the calls left are unknown", () => {
    expect(render({ kind: "nothing to do" }, { calls: { used: 0, remaining: null } })).toContain(
      "used this run: 0, left this month: unknown",
    );
  });
});

describe("publishCommand", () => {
  it("names the hosted project, or the local stack, and keeps --final", () => {
    expect(publishCommand(HOSTED, "s1", false)).toBe(COMMAND);
    expect(publishCommand(HOSTED, "s1", true)).toBe(
      "npm run stats:publish -- --snapshot s1 --final --write --confirm-project abcdefghij",
    );
    expect(publishCommand(LOCAL, "s1", false)).toBe("npm run stats:publish -- --snapshot s1 --local --write");
  });
});
