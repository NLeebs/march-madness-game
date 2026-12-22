import { describe, it, expect, vi, beforeEach } from "vitest";
import { loadSnapshotStats } from "@/application/useCases/team/loadSnapshotStats";
import { ValidationError } from "@/utils/errorHandling";
import { GameDataError } from "@/src/functions/generic/GameDataError";
import { buildConferenceMap } from "@/tests/factories";

const mocks = vi.hoisted(() => ({
  getPublishedSnapshot: vi.fn(),
  getSnapshotStatsRows: vi.fn(),
  mapRows: vi.fn(),
  createAnon: vi.fn(),
  cacheCalls: [] as Array<{ keyParts: unknown; options: unknown }>,
  anonCallsAtCacheTime: [] as number[],
}));

// Pass-through unstable_cache that records how the loader caches.
vi.mock("next/cache", () => ({
  unstable_cache: <A extends unknown[], R>(fn: (...args: A) => R, keyParts: unknown, options: unknown) => {
    mocks.anonCallsAtCacheTime.push(mocks.createAnon.mock.calls.length);
    mocks.cacheCalls.push({ keyParts, options });
    return fn;
  },
}));

vi.mock("@/infrastructure/db/supabaseAnon", () => ({
  createSupabaseAnonClient: mocks.createAnon,
}));

vi.mock("@/infrastructure/db/TeamStatsRepository", () => ({
  TeamStatsRepository: vi.fn().mockImplementation(function () {
    return {
      getPublishedSnapshot: mocks.getPublishedSnapshot,
      getSnapshotStatsRows: mocks.getSnapshotStatsRows,
    };
  }),
}));

vi.mock("@/application/mappers/mapTeamSeasonStatsToConferenceMap", () => ({
  mapTeamSeasonStatsToConferenceMap: mocks.mapRows,
}));

const SNAP = "55555555-5555-4555-8555-555555555555";
const YEAR = "123e4567-e89b-42d3-a456-426614174000";

describe("loadSnapshotStats", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cacheCalls.length = 0;
    mocks.anonCallsAtCacheTime.length = 0;
  });

  it("caches per snapshot, forever", async () => {
    mocks.getPublishedSnapshot.mockResolvedValue({ id: SNAP, yearId: YEAR });
    mocks.getSnapshotStatsRows.mockResolvedValue([]);
    mocks.mapRows.mockReturnValue({});
    await loadSnapshotStats(SNAP);
    expect(mocks.cacheCalls).toEqual([
      { keyParts: ["team-stats-snapshot", "v1", SNAP], options: { revalidate: false } },
    ]);
  });

  it("returns the mapped stats with the snapshot's year", async () => {
    const stats = buildConferenceMap({ acc: { Duke: {} } });
    const rows = [{ team_id: "t" }];
    mocks.getPublishedSnapshot.mockResolvedValue({ id: SNAP, yearId: YEAR });
    mocks.getSnapshotStatsRows.mockResolvedValue(rows);
    mocks.mapRows.mockReturnValue(stats);
    await expect(loadSnapshotStats(SNAP)).resolves.toEqual({ yearId: YEAR, stats });
    expect(mocks.getSnapshotStatsRows).toHaveBeenCalledWith(SNAP);
    expect(mocks.mapRows).toHaveBeenCalledWith(rows);
  });

  it("creates the anon client inside the cached function", async () => {
    mocks.getPublishedSnapshot.mockResolvedValue({ id: SNAP, yearId: YEAR });
    mocks.getSnapshotStatsRows.mockResolvedValue([]);
    mocks.mapRows.mockReturnValue({});
    await loadSnapshotStats(SNAP);
    expect(mocks.anonCallsAtCacheTime).toEqual([0]);
    expect(mocks.createAnon).toHaveBeenCalledTimes(1);
  });

  it("an unknown or unpublished snapshot is a ValidationError", async () => {
    mocks.getPublishedSnapshot.mockResolvedValue(null);
    await expect(loadSnapshotStats(SNAP)).rejects.toBeInstanceOf(ValidationError);
    expect(mocks.getSnapshotStatsRows).not.toHaveBeenCalled();
  });

  it("a snapshot with no stats rows propagates the GameDataError (never an empty map)", async () => {
    mocks.getPublishedSnapshot.mockResolvedValue({ id: SNAP, yearId: YEAR });
    mocks.getSnapshotStatsRows.mockRejectedValue(new GameDataError("Published snapshot has no stats rows", {}));
    await expect(loadSnapshotStats(SNAP)).rejects.toBeInstanceOf(GameDataError);
  });
});
