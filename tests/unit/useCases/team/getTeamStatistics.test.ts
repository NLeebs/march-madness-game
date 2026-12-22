import { describe, it, expect, vi, beforeEach } from "vitest";
import { createServerTiming } from "@/utils/api/serverTiming";
import { getTeamStatistics } from "@/application/useCases/team/GetTeamStatistics";
import { ValidationError } from "@/utils/errorHandling";
import { buildConferenceMap } from "@/tests/factories";

const mocks = vi.hoisted(() => ({
  getLatestPublishedSnapshotId: vi.fn(),
  loadSnapshotStats: vi.fn(),
}));

vi.mock("@/infrastructure/db/TeamStatsRepository", () => ({
  TeamStatsRepository: vi.fn().mockImplementation(function () {
    return { getLatestPublishedSnapshotId: mocks.getLatestPublishedSnapshotId };
  }),
}));

vi.mock("@/application/useCases/team/loadSnapshotStats", () => ({
  loadSnapshotStats: mocks.loadSnapshotStats,
}));

const YEAR = "123e4567-e89b-42d3-a456-426614174000";
const SNAP = "55555555-5555-4555-8555-555555555555";
const stats = buildConferenceMap({ acc: { Duke: {} } });

describe("getTeamStatistics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getLatestPublishedSnapshotId.mockResolvedValue(SNAP);
    mocks.loadSnapshotStats.mockResolvedValue({ yearId: YEAR, stats });
  });

  it("uses the year's latest published snapshot when none is given", async () => {
    const result = await getTeamStatistics({ yearId: YEAR });
    expect(mocks.getLatestPublishedSnapshotId).toHaveBeenCalledWith(YEAR);
    expect(mocks.loadSnapshotStats).toHaveBeenCalledWith(SNAP);
    expect(result).toEqual({ snapshotId: SNAP, stats });
  });

  it("a given snapshot skips the lookup", async () => {
    const given = "66666666-6666-4666-8666-666666666666";
    const result = await getTeamStatistics({ yearId: YEAR, snapshotId: given });
    expect(mocks.getLatestPublishedSnapshotId).not.toHaveBeenCalled();
    expect(mocks.loadSnapshotStats).toHaveBeenCalledWith(given);
    expect(result.snapshotId).toBe(given);
  });

  it("a year with no published snapshot is a ValidationError", async () => {
    mocks.getLatestPublishedSnapshotId.mockResolvedValue(null);
    const error = await getTeamStatistics({ yearId: YEAR }).catch((e) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain(YEAR);
    expect(mocks.loadSnapshotStats).not.toHaveBeenCalled();
  });

  it("a snapshot that belongs to another year is a ValidationError", async () => {
    mocks.loadSnapshotStats.mockResolvedValue({ yearId: "other-year", stats });
    await expect(getTeamStatistics({ yearId: YEAR, snapshotId: SNAP })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("propagates a load failure", async () => {
    mocks.loadSnapshotStats.mockRejectedValue(new Error("db down"));
    await expect(getTeamStatistics({ yearId: YEAR })).rejects.toThrow("db down");
  });

  it("records snapshot then stats", async () => {
    const timing = createServerTiming();
    await getTeamStatistics({ yearId: YEAR }, timing);
    expect(timing.header().split(", ").map((e) => e.split(";")[0])).toEqual([
      "snapshot",
      "stats",
      "total",
    ]);
  });

  it("records only stats when the snapshot is given", async () => {
    const timing = createServerTiming();
    await getTeamStatistics({ yearId: YEAR, snapshotId: SNAP }, timing);
    expect(timing.header().split(", ").map((e) => e.split(";")[0])).toEqual(["stats", "total"]);
  });
});
