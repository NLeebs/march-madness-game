import { expect, it } from "vitest";
import type { SnapshotInfo } from "@/models/teamRegistry";
import { liveSnapshot } from "@/pipeline/load";

const snapshot = (id: string, publishedAt: string | null, asOf = "2027-01-03"): SnapshotInfo => ({
  id,
  yearId: "y1",
  year: 2027,
  source: "cbbd",
  asOf,
  status: publishedAt === null ? "draft" : "published",
  isFinal: false,
  checks: {},
  createdAt: "2027-01-04T11:00:00Z",
  publishedAt,
});

it("is the last one published, whatever its day or place in the list", () => {
  const snapshots = [
    snapshot("draft", null, "2027-01-20"),
    snapshot("first", "2027-01-04T11:00:00.5+00:00", "2027-01-10"),
    snapshot("last", "2027-01-04T11:00:00.75+00:00"),
  ];

  expect(liveSnapshot(snapshots)?.id).toBe("last");
  expect(liveSnapshot(snapshots.reverse())?.id).toBe("last");
});

it("is null without a published one", () => {
  expect(liveSnapshot([snapshot("draft", null)])).toBeNull();
});
