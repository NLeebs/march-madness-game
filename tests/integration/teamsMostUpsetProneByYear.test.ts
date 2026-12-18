import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { UnauthorizedError } from "@/utils/errorHandling";
import { GET } from "@/app/api/teams/upsets/prone/[yearId]/route";
import { buildTeamPerformance } from "@/tests/factories";

const mockGetTeamsMostUpsetProneByYearId = vi.fn();

vi.mock("@/application/useCases", () => ({
  getTeamsMostUpsetProneByYearId: (...args: unknown[]) =>
    mockGetTeamsMostUpsetProneByYearId(...args),
}));

const mockRequireSignedIn = vi.fn();

vi.mock("@/utils/api/requireSignedIn", () => ({
  requireSignedIn: (...args: unknown[]) => mockRequireSignedIn(...args),
}));

function createRequest(yearId: string): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/teams/upsets/prone/${yearId}`,
    { method: "GET" },
  );
}

async function parseResponse(response: Response) {
  return response.json();
}

describe("GET /api/teams/upsets/prone/[yearId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSignedIn.mockResolvedValue("user-1");
  });

  describe("successful requests", () => {
    it("should return 200 with the most upset-prone teams for the year", async () => {
      const mockTeams = [buildTeamPerformance({ team_name: "Purdue" })];
      mockGetTeamsMostUpsetProneByYearId.mockResolvedValue(mockTeams);

      const response = await GET(createRequest("year-uuid-1"), {
        params: Promise.resolve({ yearId: "year-uuid-1" }),
      });

      expect(response.status).toBe(200);
      expect(await parseResponse(response)).toEqual(mockTeams);
      expect(mockGetTeamsMostUpsetProneByYearId).toHaveBeenCalledWith("year-uuid-1");
    });
  });

  describe("error handling", () => {
    it("should return 500 with the route path when the use case throws", async () => {
      mockGetTeamsMostUpsetProneByYearId.mockRejectedValue(new Error("Something broke"));

      const response = await GET(createRequest("test-year-id"), {
        params: Promise.resolve({ yearId: "test-year-id" }),
      });

      expect(response.status).toBe(500);
      const json = await parseResponse(response);
      expect(json.error.message).toBe("Something broke");
      expect(json.error.path).toBe("/api/teams/upsets/prone/test-year-id");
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
      expect(mockGetTeamsMostUpsetProneByYearId).not.toHaveBeenCalled();
    });
  });
});
