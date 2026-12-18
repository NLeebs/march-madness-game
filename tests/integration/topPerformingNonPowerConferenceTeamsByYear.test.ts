import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { UnauthorizedError } from "@/utils/errorHandling";
import { GET } from "@/app/api/teams/top-performers/non-power-conference/[yearId]/route";
import { buildTeamPerformance } from "@/tests/factories";

const mockGetTopPerformingNonPowerConferenceTeamsByYear = vi.fn();

vi.mock("@/application/useCases", () => ({
  getTopPerformingNonPowerConferenceTeamsByYear: (...args: unknown[]) =>
    mockGetTopPerformingNonPowerConferenceTeamsByYear(...args),
}));

const mockRequireSignedIn = vi.fn();

vi.mock("@/utils/api/requireSignedIn", () => ({
  requireSignedIn: (...args: unknown[]) => mockRequireSignedIn(...args),
}));

function createRequest(yearId: string): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/teams/top-performers/non-power-conference/${yearId}`,
    { method: "GET" },
  );
}

async function parseResponse(response: Response) {
  return response.json();
}

describe("GET /api/teams/top-performers/non-power-conference/[yearId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSignedIn.mockResolvedValue("user-1");
  });

  describe("successful requests", () => {
    it("should return 200 with top non power conference teams for a valid year id", async () => {
      const mockTeams = [
        buildTeamPerformance({
          team_name: "Gonzaga",
          team_logo: "/team-logos/wcc/gonzaga.png",
        }),
        buildTeamPerformance({
          team_id: "33333333-3333-3333-3333-333333333333",
          team_name: "Memphis",
          conference_id: "44444444-4444-4444-4444-444444444444",
          tournament_points_scored: 133,
        }),
      ];
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockResolvedValue(
        mockTeams,
      );

      const response = await GET(createRequest("year-uuid-1"), {
        params: Promise.resolve({ yearId: "year-uuid-1" }),
      });

      expect(response.status).toBe(200);
      const json = await parseResponse(response);
      expect(json).toEqual(mockTeams);
    });

    it("should pass year id param to the use case", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockResolvedValue([]);

      await GET(createRequest("specific-year-id"), {
        params: Promise.resolve({ yearId: "specific-year-id" }),
      });

      expect(
        mockGetTopPerformingNonPowerConferenceTeamsByYear,
      ).toHaveBeenCalledWith("specific-year-id");
      expect(
        mockGetTopPerformingNonPowerConferenceTeamsByYear,
      ).toHaveBeenCalledTimes(1);
    });

    it("should return 200 with an empty array when no teams are found", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockResolvedValue([]);

      const response = await GET(createRequest("year-uuid-1"), {
        params: Promise.resolve({ yearId: "year-uuid-1" }),
      });

      expect(response.status).toBe(200);
      const json = await parseResponse(response);
      expect(json).toEqual([]);
    });
  });

  describe("error handling", () => {
    it("should return 500 when the use case throws a generic error", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockRejectedValue(
        new Error(
          "Failed to fetch top performing non power conference teams: connection refused",
        ),
      );

      const response = await GET(createRequest("year-uuid-1"), {
        params: Promise.resolve({ yearId: "year-uuid-1" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.success).toBe(false);
      expect(json.error.message).toBe(
        "Failed to fetch top performing non power conference teams: connection refused",
      );
    });

    it("should return error response with correct structure and path", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockRejectedValue(
        new Error("Something broke"),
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
            path: "/api/teams/top-performers/non-power-conference/test-year-id",
          }),
        }),
      );
    });

    it("should return 500 when no team performance records are found", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockRejectedValue(
        new Error(
          "No top performing teams found for non-power conferences and year_id: missing-year-id",
        ),
      );

      const response = await GET(createRequest("missing-year-id"), {
        params: Promise.resolve({ yearId: "missing-year-id" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.error.message).toContain("No top performing teams found");
    });
  });

  describe("response format", () => {
    it("should return JSON content type", async () => {
      mockGetTopPerformingNonPowerConferenceTeamsByYear.mockResolvedValue([
        buildTeamPerformance(),
      ]);

      const response = await GET(createRequest("year-uuid-1"), {
        params: Promise.resolve({ yearId: "year-uuid-1" }),
      });

      expect(response.headers.get("content-type")).toContain("application/json");
    });
  });

  describe("sign-in", () => {
    it("returns 401 and does not call the use case when not signed in", async () => {
      mockRequireSignedIn.mockRejectedValue(
        new UnauthorizedError("Sign in to view the dashboards", "SIGN_IN_REQUIRED"),
      );

      const response = await GET(createRequest("signed-out-id"), {
        params: Promise.resolve({ yearId: "signed-out-id" }),
      });

      expect(response.status).toBe(401);
      const json = await parseResponse(response);
      expect(json.error.message).toBe("Sign in to view the dashboards");
      expect(mockGetTopPerformingNonPowerConferenceTeamsByYear).not.toHaveBeenCalled();
    });
  });
});
