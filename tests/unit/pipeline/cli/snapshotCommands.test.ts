import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SnapshotInfo } from "@/models/teamRegistry";
import { runPublish, type PublishDeps } from "@/pipeline/cli/publish";
import { runReport, type ReportDeps } from "@/pipeline/cli/report";
import type { PublishOptions, Target } from "@/pipeline/cli/target";
import { buildStoredChecks } from "@/tests/factories";

const TARGET: Target = {
  mode: "hosted",
  url: "https://abcdefghij.supabase.co",
  serviceKey: "secret-key",
  projectRef: "abcdefghij",
};

function snapshot(overrides: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    id: "live",
    yearId: "y2027",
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

const DRAFT = snapshot({
  id: "draft",
  asOf: "2027-01-10",
  status: "draft",
  publishedAt: null,
  checks: buildStoredChecks({ holds: ["games are missing: 2 of 100"] }),
});

let snapshots: SnapshotInfo[];
let printed: string[];
let publish: ReturnType<typeof vi.fn<(id: string, final: boolean) => Promise<void>>>;
let deps: ReportDeps & PublishDeps;
const output = () => printed.join("\n");

beforeEach(() => {
  snapshots = [DRAFT, snapshot()];
  printed = [];
  publish = vi.fn(async () => void printed.push("(published)"));
  deps = {
    registry: { getYear: async (year) => (year === 2027 ? { id: "y2027", year } : null) },
    snapshots: {
      listSnapshots: async (yearId) => (yearId === "y2027" ? snapshots : []),
      getSnapshot: async (id) => snapshots.find((entry) => entry.id === id) ?? null,
      publish,
    },
    target: TARGET,
    print: (text) => void printed.push(text),
  };
});

describe("runReport", () => {
  it("lists a season's snapshots", async () => {
    expect(await runReport({ local: false, season: 2027, snapshot: null }, deps)).toBe(0);

    expect(output()).toContain("# Stats snapshots of 2027");
    expect(output()).toContain("- 2027-01-10 draft: draft");
    expect(output()).toContain("- 2027-01-03 live: published, live");
  });

  it("shows one snapshot", async () => {
    expect(await runReport({ local: false, season: null, snapshot: "draft" }, deps)).toBe(0);

    expect(output()).toContain("# Snapshot draft");
    expect(output()).toContain("- games are missing: 2 of 100");
  });

  it("fails on a season or snapshot that isn't there", async () => {
    expect(await runReport({ local: false, season: 2030, snapshot: null }, deps)).toBe(1);
    expect(output()).toContain("no years row for 2030");
    expect(await runReport({ local: false, season: null, snapshot: "gone" }, deps)).toBe(1);
    expect(output()).toContain("no snapshot gone");
  });

  it("fails on a database error", async () => {
    deps.snapshots.getSnapshot = async () => {
      throw new Error("Failed to fetch snapshot: boom");
    };

    expect(await runReport({ local: false, season: null, snapshot: "draft" }, deps)).toBe(1);
    expect(output()).toBe("Failed: Failed to fetch snapshot: boom");
  });
});

describe("runPublish", () => {
  const run = (overrides: Partial<PublishOptions> = {}) =>
    runPublish(
      { snapshot: "draft", final: false, local: false, write: true, confirmProject: "abcdefghij", ...overrides },
      deps,
    );

  it("shows the snapshot, then publishes it", async () => {
    expect(await run()).toBe(0);

    expect(publish).toHaveBeenCalledExactlyOnceWith("draft", false);
    expect(printed[0]).toContain("# Snapshot draft");
    expect(printed[1]).toBe("(published)");
    expect(printed[2]).toContain("Published snapshot draft.");
  });

  it("publishes a season's first snapshot, and its final one", async () => {
    snapshots = [DRAFT];

    expect(await run({ final: true })).toBe(0);

    expect(publish).toHaveBeenCalledExactlyOnceWith("draft", true);
    expect(output()).toContain("Published snapshot draft as the final one of 2027.");
  });

  it("allows a draft of the live snapshot's own day", async () => {
    snapshots = [{ ...DRAFT, asOf: "2027-01-03" }, snapshot()];

    expect(await run()).toBe(0);
  });

  it("changes nothing without --write, and gives the command that does", async () => {
    expect(await run({ write: false, final: true })).toBe(0);

    expect(publish).not.toHaveBeenCalled();
    expect(output()).toContain("Dry run: nothing was published.");
    expect(output()).toContain(
      "npm run stats:publish -- --snapshot draft --final --write --confirm-project abcdefghij",
    );
  });

  it.each<[string, Partial<PublishOptions>, SnapshotInfo[], RegExp]>([
    ["an unknown snapshot", { snapshot: "gone" }, [DRAFT], /no snapshot gone/],
    ["a published snapshot", { snapshot: "live" }, [DRAFT, snapshot()], /already published/],
    [
      "a draft older than the live snapshot",
      {},
      [snapshot({ id: "newer", asOf: "2027-01-17" }), DRAFT],
      /live snapshot is of 2027-01-17/,
    ],
    ["a season with a final snapshot", {}, [DRAFT, snapshot({ isFinal: true })], /2027 has a final snapshot/],
  ])("refuses %s", async (_case, overrides, stored, message) => {
    snapshots = stored;

    expect(await run(overrides)).toBe(1);
    expect(await run({ ...overrides, write: false })).toBe(1);

    expect(publish).not.toHaveBeenCalled();
    expect(output()).toMatch(message);
  });

  describe("with --final and missing games", () => {
    const LEFT_OUT = [{ game: 7, teams: "Birch at Alder", date: "2027-01-09", reason: "no box score" }];
    const missingGames = (passed: boolean) => [{ name: "Missing games", passed, detail: "1 of 2208 (0.0%)" }];
    const draftWith = (checks: SnapshotInfo["checks"]) => [{ ...DRAFT, checks }];

    it.each<[string, SnapshotInfo["checks"], RegExp]>([
      ["a box score", buildStoredChecks({ leftOut: LEFT_OUT, lines: missingGames(true) }), /1 game is missing/],
      ["a final result", buildStoredChecks({ gamesNotFinal: 2, lines: missingGames(true) }), /2 games are missing/],
      ["readable checks", { note: "other JSON" }, /doesn't say whether games are missing/],
    ])("refuses a draft that lacks %s and wasn't held for it", async (_case, checks, message) => {
      snapshots = draftWith(checks);

      expect(await run({ final: true })).toBe(1);
      expect(await run({ final: true, write: false })).toBe(1);

      expect(publish).not.toHaveBeenCalled();
      expect(output()).toMatch(message);
      expect(output()).toContain("stats:refresh -- --season 2027 --day 2027-01-10 --final");
    });

    it("still lets the owner release a draft that was held for them", async () => {
      snapshots = draftWith(
        buildStoredChecks({ leftOut: LEFT_OUT, lines: missingGames(false), holds: ["games are missing: 1 of 2208"] }),
      );

      expect(await run({ final: true })).toBe(0);

      expect(publish).toHaveBeenCalledExactlyOnceWith("draft", true);
    });

    it("doesn't matter without --final", async () => {
      snapshots = draftWith(buildStoredChecks({ leftOut: LEFT_OUT, lines: missingGames(true) }));

      expect(await run()).toBe(0);
    });
  });

  it("fails with the database's own refusal", async () => {
    publish.mockRejectedValue(new Error("Failed to publish the snapshot: 3 teams have no stats"));

    expect(await run()).toBe(1);

    expect(output()).toContain("Failed: Failed to publish the snapshot: 3 teams have no stats");
    expect(output()).not.toContain("Published snapshot");
  });
});
