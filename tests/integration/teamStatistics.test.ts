import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/team-statistics/[yearId]/route";
import { buildConferenceMap } from "@/tests/factories";
import { ValidationError } from "@/utils/errorHandling";
import type { ServerTiming } from "@/utils/api/serverTiming";

const SNAP = "55555555-5555-4555-8555-555555555555";
const mockGetTeamStatistics = vi.fn();

vi.mock("@/application/useCases", () => ({
  getTeamStatistics: (...args: unknown[]) =>
    mockGetTeamStatistics(...args),
}));


const phaseNames = (response: Response) =>
  (response.headers.get("Server-Timing") ?? "").split(", ").map((e) => e.split(";")[0]);

function createRequest(yearId: string): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/team-statistics/${yearId}`,
    { method: "GET" }
  );
}

async function parseResponse(response: Response) {
  return response.json();
}

describe("GET /api/team-statistics/[yearId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("successful requests", () => {
    it("should return 200 with team statistics", async () => {
      const mockStats = buildConferenceMap({
        acc: { Duke: {}, UNC: {} },
        bigTen: { Purdue: {} },
      });
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: mockStats });

      const response = await GET(createRequest("year-uuid-123"), {
        params: Promise.resolve({ yearId: "year-uuid-123" }),
      });

      expect(response.status).toBe(200);
      const json = await parseResponse(response);
      expect(json).toEqual(mockStats);
    });

    it("should pass the yearId param to the use case", async () => {
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: {} });

      await GET(createRequest("specific-year-uuid"), {
        params: Promise.resolve({ yearId: "specific-year-uuid" }),
      });

      expect(mockGetTeamStatistics).toHaveBeenCalledWith(
        { yearId: "specific-year-uuid" },
        expect.anything()
      );
      expect(mockGetTeamStatistics).toHaveBeenCalledTimes(1);
    });

    it("returns the stats only, not the snapshot id", async () => {
      const mockStats = buildConferenceMap({ acc: { Duke: {} } });
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: mockStats });
      const response = await GET(createRequest("y"), { params: Promise.resolve({ yearId: "y" }) });
      const json = await parseResponse(response);
      expect(json).toEqual(mockStats);
      expect(json).not.toHaveProperty("snapshotId");
    });

    it("should return the full conference map structure", async () => {
      const mockStats = buildConferenceMap({
        acc: { Duke: { rpi: "0.90" } },
      });
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: mockStats });

      const response = await GET(createRequest("year-uuid"), {
        params: Promise.resolve({ yearId: "year-uuid" }),
      });

      const json = await parseResponse(response);
      expect(json.acc).toBeDefined();
      expect(json.acc.Duke).toBeDefined();
      expect(json.acc.Duke.name).toBe("Duke");
      expect(json.acc.Duke.rpi).toBe("0.90");
    });
  });

  describe("error handling", () => {
    it("should return 500 when the use case throws a generic error", async () => {
      mockGetTeamStatistics.mockRejectedValue(
        new Error("Database connection failed")
      );

      const response = await GET(createRequest("year-uuid"), {
        params: Promise.resolve({ yearId: "year-uuid" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.success).toBe(false);
      expect(json.error.message).toBe("Database connection failed");
    });

    it("should return error response with correct structure and path", async () => {
      mockGetTeamStatistics.mockRejectedValue(
        new Error("Something broke")
      );

      const response = await GET(createRequest("test-year-id"), {
        params: Promise.resolve({ yearId: "test-year-id" }),
      });

      const json = await parseResponse(response);
      expect(json).toEqual(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            message: expect.any(String),
            statusCode: expect.any(Number),
            timestamp: expect.any(String),
            path: "/api/team-statistics/test-year-id",
          }),
        })
      );
    });

    it("should return 400 when the year has no published snapshot", async () => {
      mockGetTeamStatistics.mockRejectedValue(
        new ValidationError("No published team stats for year nonexistent-uuid")
      );
      const response = await GET(createRequest("nonexistent-uuid"), {
        params: Promise.resolve({ yearId: "nonexistent-uuid" }),
      });
      expect(response.status).toBe(400);
    });

    it("should return 500 when year is not found in Supabase", async () => {
      mockGetTeamStatistics.mockRejectedValue(
        new Error("No year found for id: nonexistent-uuid")
      );

      const response = await GET(createRequest("nonexistent-uuid"), {
        params: Promise.resolve({ yearId: "nonexistent-uuid" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.error.message).toContain("No year found");
    });

    it("should return 500 when the stats load fails", async () => {
      mockGetTeamStatistics.mockRejectedValue(
        new Error("Error fetching team statistics: 2025")
      );

      const response = await GET(createRequest("year-uuid"), {
        params: Promise.resolve({ yearId: "year-uuid" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.error.message).toContain("Error fetching team statistics");
    });
  });

  describe("response format", () => {
    it("should return JSON content type", async () => {
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: {} });

      const response = await GET(createRequest("year-uuid"), {
        params: Promise.resolve({ yearId: "year-uuid" }),
      });

      expect(response.headers.get("content-type")).toContain(
        "application/json"
      );
    });

    it("should return empty object when no stats exist", async () => {
      mockGetTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: {} });

      const response = await GET(createRequest("year-uuid"), {
        params: Promise.resolve({ yearId: "year-uuid" }),
      });

      expect(response.status).toBe(200);
      const json = await parseResponse(response);
      expect(json).toEqual({});
    });
  });

  describe("server timing", () => {
    it("a success carries the use case's phases and total", async () => {
      mockGetTeamStatistics.mockImplementation(
        async (_args: unknown, timing: ServerTiming) => {
          await timing.time("snapshot", () => 0);
          await timing.time("stats", () => 0);
          return { snapshotId: SNAP, stats: {} };
        }
      );
      const response = await GET(createRequest("y"), {
        params: Promise.resolve({ yearId: "y" }),
      });
      expect(phaseNames(response)).toEqual(["snapshot", "stats", "total"]);
    });

    it("a 500 carries total", async () => {
      mockGetTeamStatistics.mockRejectedValue(new Error("db down"));
      const response = await GET(createRequest("y"), {
        params: Promise.resolve({ yearId: "y" }),
      });
      expect(response.status).toBe(500);
      expect(phaseNames(response)).toEqual(["total"]);
    });
  });
});
