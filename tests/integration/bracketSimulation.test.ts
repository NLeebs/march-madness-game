import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/bracket/simulation/route";
import { RateLimitError, ValidationError } from "@/utils/errorHandling";
import type { ServerTiming } from "@/utils/api/serverTiming";
import { buildRoundOneMatchups } from "@/src/functions/tournament/buildRoundOneMatchups";
import { seedTournament } from "@/src/functions/tournament/seedTournament";
import { buildLeague, chalkPicks } from "@/tests/factories";

const mockPlayTournament = vi.fn();
const mockGetSessionUserId = vi.fn();
const mockEnforceRateLimit = vi.fn();
const mockVerifyFieldToken = vi.fn();
const mockEnforceBurstLimit = vi.fn();
const mockCountSavedBracket = vi.fn();

vi.mock("@/application/useCases", () => ({
  playTournament: (...args: unknown[]) => mockPlayTournament(...args),
}));

vi.mock("@/utils/api/getSessionUserId", () => ({
  getSessionUserId: () => mockGetSessionUserId(),
}));

vi.mock("@/utils/api/fieldToken", () => ({
  verifyFieldToken: (...args: unknown[]) => mockVerifyFieldToken(...args),
}));

vi.mock("@/utils/api/rateLimit", () => ({
  enforceRateLimit: (...args: unknown[]) => mockEnforceRateLimit(...args),
  enforceBurstLimit: (...args: unknown[]) => mockEnforceBurstLimit(...args),
  countSavedBracket: () => mockCountSavedBracket(),
}));

vi.mock("@/utils/api/allowedOrigins", () => ({
  getAllowedOrigins: () => ["http://localhost:3000"],
}));


const phaseNames = (response: Response) =>
  (response.headers.get("Server-Timing") ?? "").split(", ").map((e) => e.split(";")[0]);

const FIELD_TOKEN = "signed.field-token";
const ANON_ID = "223e4567-e89b-42d3-a456-426614174001";
const SESSION_ID = "323e4567-e89b-42d3-a456-426614174002";

const league = buildLeague();
const teamNames = Object.values(league.teamStats).flatMap((conf) =>
  Object.keys(conf)
);

function buildValidBody(overrides: Record<string, unknown> = {}) {
  const field = {
    tournamentTeams: teamNames.slice(0, 60),
    playinTeams: {
      elevenSeeds: teamNames.slice(60, 64),
      sixteenSeeds: teamNames.slice(64, 68),
    },
  };
  const roundOne = buildRoundOneMatchups(
    seedTournament(field.tournamentTeams),
    field.playinTeams
  );
  return {
    fieldToken: FIELD_TOKEN,
    picks: chalkPicks(roundOne),
    anonUserId: ANON_ID,
    ...overrides,
  };
}

function createRequest(
  body: unknown,
  options: {
    method?: string;
    contentType?: string;
    origin?: string;
    ip?: string;
  } = {}
): NextRequest {
  const {
    method = "POST",
    contentType = "application/json",
    origin = "http://localhost:3000",
    ip,
  } = options;

  const headers: Record<string, string> = {};
  if (contentType) headers["content-type"] = contentType;
  if (origin) headers["origin"] = origin;
  if (ip) headers["x-forwarded-for"] = ip;

  return new NextRequest("http://localhost:3000/api/bracket/simulation", {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

async function parseResponse(response: Response) {
  return response.json();
}

describe("POST /api/bracket/simulation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "development");
    mockEnforceRateLimit.mockResolvedValue(undefined);
    mockEnforceBurstLimit.mockReturnValue(undefined);
    mockCountSavedBracket.mockResolvedValue(undefined);
    mockVerifyFieldToken.mockReturnValue({});
    mockGetSessionUserId.mockResolvedValue(null);
    mockPlayTournament.mockResolvedValue({
      bracketId: "new-bracket-uuid",
      playerScore: 10,
    });
  });

  it("returns 201 with the use case result", async () => {
    const response = await POST(createRequest(buildValidBody()));

    expect(response.status).toBe(201);
    expect(await parseResponse(response)).toEqual({
      bracketId: "new-bracket-uuid",
      playerScore: 10,
    });
  });

  it("passes fieldToken to the use case", async () => {
    const body = buildValidBody({ fieldToken: "another.token" });

    await POST(createRequest(body));

    expect(mockPlayTournament).toHaveBeenCalledWith(
      expect.objectContaining({ fieldToken: "another.token" }),
      expect.anything()
    );
  });

  it("session user wins: userId from session, anonUserId null even if sent", async () => {
    mockGetSessionUserId.mockResolvedValue(SESSION_ID);
    const body = buildValidBody();

    await POST(createRequest(body));

    expect(mockPlayTournament).toHaveBeenCalledTimes(1);
    expect(mockPlayTournament).toHaveBeenCalledWith({
      fieldToken: FIELD_TOKEN,
      picks: body.picks,
      userId: SESSION_ID,
      anonUserId: null,
    }, expect.anything());
  });

  it("no session: anonUserId comes from the body", async () => {
    await POST(createRequest(buildValidBody()));

    expect(mockPlayTournament).toHaveBeenCalledWith(
      expect.objectContaining({ userId: null, anonUserId: ANON_ID }),
      expect.anything()
    );
  });

  it("no session and no anonUserId: passes nulls to the use case", async () => {
    await POST(createRequest(buildValidBody({ anonUserId: undefined })));

    expect(mockPlayTournament).toHaveBeenCalledWith(
      expect.objectContaining({ userId: null, anonUserId: null }),
      expect.anything()
    );
  });

  describe("rate limit", () => {
    it("returns 429 with Retry-After when the limiter denies", async () => {
      mockEnforceRateLimit.mockRejectedValue(new RateLimitError(42, "minute"));

      const response = await POST(createRequest(buildValidBody()));

      expect(response.status).toBe(429);
      expect(response.headers.get("Retry-After")).toBe("42");
      expect((await parseResponse(response)).error.details).toEqual({
        retryAfterSeconds: 42,
        window: "minute",
      });
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("checks the tournament limit", async () => {
      await POST(createRequest(buildValidBody()));

      expect(mockEnforceRateLimit).toHaveBeenCalledWith(
        expect.anything(),
        "tournament"
      );
    });

    it("answers 400 and spends no budget on an invalid field token", async () => {
      mockVerifyFieldToken.mockImplementation(() => {
        throw new ValidationError("The tournament field is invalid or expired");
      });

      const response = await POST(createRequest(buildValidBody()));

      expect(response.status).toBe(400);
      expect((await parseResponse(response)).error.message).toBe(
        "The tournament field is invalid or expired"
      );
      expect(mockEnforceRateLimit).not.toHaveBeenCalled();
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("verifies the field token before checking the limit", async () => {
      await POST(createRequest(buildValidBody({ fieldToken: "a.token" })));

      expect(mockVerifyFieldToken).toHaveBeenCalledWith("a.token");
      expect(mockEnforceRateLimit).toHaveBeenCalledTimes(1);
    });

    it("answers 429 from the burst limit before reading the body", async () => {
      mockEnforceBurstLimit.mockImplementation(() => {
        throw new RateLimitError(30, "minute");
      });

      const response = await POST(
        createRequest(buildValidBody({ playerScore: 100 }))
      );

      expect(response.status).toBe(429);
      expect(mockEnforceBurstLimit).toHaveBeenCalledWith(
        expect.anything(),
        "tournament"
      );
      expect(mockVerifyFieldToken).not.toHaveBeenCalled();
      expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    });

    it("counts a saved bracket against the site-wide cap", async () => {
      await POST(createRequest(buildValidBody()));

      expect(mockCountSavedBracket).toHaveBeenCalledTimes(1);
    });

    it("does not count an unsaved bracket (preview) against the site-wide cap", async () => {
      mockPlayTournament.mockResolvedValue({ bracketId: null, playerScore: 10 });

      const response = await POST(createRequest(buildValidBody()));

      expect(response.status).toBe(201);
      expect(mockCountSavedBracket).not.toHaveBeenCalled();
    });

    it("does not count a request the use case rejects", async () => {
      mockPlayTournament.mockRejectedValue(new ValidationError("bad picks"));

      await POST(createRequest(buildValidBody()));

      expect(mockCountSavedBracket).not.toHaveBeenCalled();
    });

    it("does not spend budget on a body that fails validation", async () => {
      const response = await POST(
        createRequest(buildValidBody({ playerScore: 100 }))
      );

      expect(response.status).toBe(400);
      expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    });
  });

  describe("request body validation", () => {
    it("returns 400 when the body has userId", async () => {
      const response = await POST(
        createRequest(buildValidBody({ userId: SESSION_ID }))
      );

      expect(response.status).toBe(400);
      expect((await parseResponse(response)).success).toBe(false);
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("returns 400 when the body has playerScore", async () => {
      const response = await POST(
        createRequest(buildValidBody({ playerScore: 100 }))
      );

      expect(response.status).toBe(400);
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("returns 400 for malformed picks", async () => {
      const response = await POST(
        createRequest(buildValidBody({ picks: { roundTwoPicks: {} } }))
      );

      expect(response.status).toBe(400);
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("returns 400 when the body has yearId or field", async () => {
      for (const extra of [{ yearId: "x" }, { field: {} }]) {
        const response = await POST(createRequest(buildValidBody(extra)));
        expect(response.status).toBe(400);
      }
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("returns 400 when fieldToken is missing", async () => {
      const response = await POST(
        createRequest(buildValidBody({ fieldToken: undefined }))
      );

      expect(response.status).toBe(400);
      expect(mockPlayTournament).not.toHaveBeenCalled();
    });

    it("returns 400 when anonUserId is not a uuid", async () => {
      const response = await POST(
        createRequest(buildValidBody({ anonUserId: "not-a-uuid" }))
      );

      expect(response.status).toBe(400);
    });
  });

  describe("security middleware", () => {
    it("returns 400 when content-type is not application/json", async () => {
      const response = await POST(
        createRequest(buildValidBody(), { contentType: "text/plain" })
      );

      expect(response.status).toBe(400);
      const json = await parseResponse(response);
      expect(json.success).toBe(false);
      expect(json.error.message).toContain("Content-Type");
    });

    it("returns 400 when content-type header is missing", async () => {
      const request = new NextRequest(
        "http://localhost:3000/api/bracket/simulation",
        {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
          body: JSON.stringify(buildValidBody()),
        }
      );

      const response = await POST(request);

      expect(response.status).toBe(400);
      expect((await parseResponse(response)).error.message).toContain(
        "Content-Type"
      );
    });
  });

  describe("use case error handling", () => {
    it("returns 400 when the use case throws ValidationError", async () => {
      mockPlayTournament.mockRejectedValue(
        new ValidationError("Picks are inconsistent")
      );

      const response = await POST(createRequest(buildValidBody()));

      expect(response.status).toBe(400);
      expect((await parseResponse(response)).error.message).toBe(
        "Picks are inconsistent"
      );
    });

    it("returns the 500 error shape on a generic error", async () => {
      mockPlayTournament.mockRejectedValue(
        new Error("Database connection failed")
      );

      const response = await POST(createRequest(buildValidBody()));

      expect(response.status).toBe(500);
      expect(await parseResponse(response)).toEqual(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            message: "Database connection failed",
            statusCode: 500,
            timestamp: expect.any(String),
            path: "/api/bracket/simulation",
          }),
        })
      );
    });
  });

  describe("server timing", () => {
    it("a saved bracket carries checks, token, ratelimit, session, count and total", async () => {
      const response = await POST(createRequest(buildValidBody()));
      expect(phaseNames(response)).toEqual([
        "checks", "token", "ratelimit", "session", "count", "total",
      ]);
    });

    it("passes its recorder to playTournament", async () => {
      mockPlayTournament.mockImplementation(async (_dto: unknown, timing: ServerTiming) => {
        await timing.time("sim", () => 0);
        return { bracketId: "b", playerScore: 1 };
      });
      const response = await POST(createRequest(buildValidBody()));
      expect(phaseNames(response)).toContain("sim");
    });

    it("a preview result (bracketId null) has no count", async () => {
      mockPlayTournament.mockResolvedValue({ bracketId: null, playerScore: 1 });
      const response = await POST(createRequest(buildValidBody()));
      expect(phaseNames(response)).not.toContain("count");
    });

    it("a forged token's 400 carries checks and token but not ratelimit", async () => {
      mockVerifyFieldToken.mockImplementation(() => {
        throw new ValidationError("The tournament field is invalid or expired");
      });
      const response = await POST(createRequest(buildValidBody()));
      expect(response.status).toBe(400);
      expect(phaseNames(response)).toEqual(["checks", "token", "total"]);
    });
  });
});
