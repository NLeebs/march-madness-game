import { describe, expect, it } from "vitest";
import type { SnapshotInfo } from "@/models/teamRegistry";
import { renderSnapshot, renderSnapshotList } from "@/pipeline/report";
import { buildStoredChecks } from "@/tests/factories";

function snapshot(overrides: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    id: "s1",
    yearId: "y1",
    year: 2027,
    source: "cbbd",
    asOf: "2027-01-03",
    status: "published",
    isFinal: false,
    checks: buildStoredChecks(),
    createdAt: "2027-01-04T11:00:00Z",
    publishedAt: "2027-01-04T11:00:01Z",
    ...overrides,
  };
}

const HELD = buildStoredChecks({
  gamesCounted: 98,
  holds: ["games are missing: 2 of 100"],
  leftOut: [{ game: 7, teams: "Birch at Alder", date: "2027-01-01", reason: "no box score yet" }],
});

describe("renderSnapshot", () => {
  it("shows a snapshot and its stored checks", () => {
    const report = renderSnapshot(snapshot({ status: "draft", publishedAt: null, checks: HELD }));

    expect(report.split("\n")[0]).toBe("# Snapshot s1");
    expect(report).toContain("- Season: 2027");
    expect(report).toContain("- Day: 2027-01-03");
    expect(report).toContain("- Status: draft");
    expect(report).toContain("- games are missing: 2 of 100");
    expect(report).toContain("- passed: Missing games: 0 of 2208 (0.0%)");
    expect(report).toContain("- 2027-01-01 Birch at Alder: no box score yet (game 7)");
  });

  it("shows a final one", () => {
    expect(renderSnapshot(snapshot({ isFinal: true }))).toContain("- Status: published 2027-01-04, final");
  });

  it("says when the snapshot stores no details of ours", () => {
    const report = renderSnapshot(snapshot({ source: "teamrankings", checks: { differences: 0 } }));

    expect(report).toContain("no details stored");
    expect(report).toContain("- Source: teamrankings");
    expect(report).not.toContain("## Checks");
  });
});

describe("renderSnapshotList", () => {
  it("lists every snapshot, with the live one marked", () => {
    const list = renderSnapshotList(2027, [
      snapshot({ id: "s3", asOf: "2027-01-10", status: "draft", publishedAt: null, checks: HELD }),
      snapshot({ id: "s2", publishedAt: "2027-01-05T00:00:00Z", isFinal: true }),
      snapshot({ id: "s1" }),
    ]);

    expect(list).toBe(
      [
        "# Stats snapshots of 2027",
        "",
        "- 2027-01-10 s3: draft, 98 games, held for: games are missing: 2 of 100",
        "- 2027-01-03 s2: published, final, live, 2208 games",
        "- 2027-01-03 s1: published, 2208 games",
      ].join("\n"),
    );
  });

  it("lists snapshots without our details, and says when there are none", () => {
    expect(renderSnapshotList(2026, [snapshot({ checks: {}, isFinal: true })])).toContain(
      "- 2027-01-03 s1: published, final, live, no details stored",
    );
    expect(renderSnapshotList(2028, [])).toBe("# Stats snapshots of 2028\n\nnone");
  });
});
