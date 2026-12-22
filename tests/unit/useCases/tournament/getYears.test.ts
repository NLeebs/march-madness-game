import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getYears } from "@/application/useCases";
import { buildYear } from "@/tests/factories";

const mockGetYears = vi.fn();
const mockGetPublishedYearIds = vi.fn();

const anonClient = vi.hoisted(() => ({ anon: true }));

vi.mock("@/infrastructure/db/supabaseAnon", () => ({
  createSupabaseAnonClient: () => anonClient,
}));

vi.mock("@/infrastructure/db/TournamentRepository", () => ({
  TournamentRepository: vi.fn().mockImplementation(function () {
    return {
      getYears: mockGetYears,
    };
  }),
}));

vi.mock("@/infrastructure/db/TeamStatsRepository", () => ({
  TeamStatsRepository: vi.fn().mockImplementation(function () {
    return {
      getYearIdsWithPublishedSnapshot: mockGetPublishedYearIds,
    };
  }),
}));

describe("getYears", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds both repositories with the cookie-less anon client, so the result can be cached", async () => {
    mockGetYears.mockResolvedValue([]);
    mockGetPublishedYearIds.mockResolvedValue([]);

    await getYears();

    expect(TournamentRepository).toHaveBeenCalledWith(anonClient);
    expect(TeamStatsRepository).toHaveBeenCalledWith(anonClient);
  });

  it("hides a year that has no published snapshot yet (the January 1 cron case)", async () => {
    const years = [
      buildYear({ id: "id-2025", year: 2025 }),
      buildYear({ id: "id-2026", year: 2026 }),
      buildYear({ id: "id-2027", year: 2027 }),
    ];
    mockGetYears.mockResolvedValue(years);
    mockGetPublishedYearIds.mockResolvedValue(["id-2025", "id-2026"]);

    const result = await getYears();

    expect(result).toEqual([years[0], years[1]]);
  });

  it("keeps the order the years repository returned (oldest first)", async () => {
    const years = [
      buildYear({ id: "a", year: 2023 }),
      buildYear({ id: "b", year: 2024 }),
    ];
    mockGetYears.mockResolvedValue(years);
    mockGetPublishedYearIds.mockResolvedValue(["b", "a"]);

    expect(await getYears()).toEqual(years);
  });

  it("throws when there are years but none has a published snapshot, so an empty list is never cached", async () => {
    mockGetYears.mockResolvedValue([buildYear({ id: "a", year: 2024 })]);
    mockGetPublishedYearIds.mockResolvedValue([]);

    await expect(getYears()).rejects.toThrow("No year has published team stats");
  });

  it("returns an empty array when there are no years", async () => {
    mockGetYears.mockResolvedValue([]);
    mockGetPublishedYearIds.mockResolvedValue(["a"]);

    expect(await getYears()).toEqual([]);
  });

  it("starts both loads before either finishes", async () => {
    mockGetYears.mockReturnValueOnce(new Promise(() => {}));
    mockGetPublishedYearIds.mockResolvedValue([]);

    void getYears();
    await Promise.resolve();

    expect(mockGetPublishedYearIds).toHaveBeenCalledTimes(1);
  });

  it("propagates errors from the years load", async () => {
    mockGetYears.mockRejectedValue(
      new Error("Failed to fetch years: connection refused"),
    );
    mockGetPublishedYearIds.mockResolvedValue([]);

    await expect(getYears()).rejects.toThrow("Failed to fetch years");
  });

  it("reports the years error when both loads fail, even if the snapshot load fails first", async () => {
    mockGetYears.mockReturnValueOnce(
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Failed to fetch years: connection refused")), 0),
      ),
    );
    mockGetPublishedYearIds.mockRejectedValue(new Error("Failed to fetch snapshot years"));

    await expect(getYears()).rejects.toThrow("Failed to fetch years");
  });

  it("propagates errors from the snapshot load", async () => {
    mockGetYears.mockResolvedValue([]);
    mockGetPublishedYearIds.mockRejectedValue(new Error("Failed to fetch snapshot years"));

    await expect(getYears()).rejects.toThrow("Failed to fetch snapshot years");
  });
});
