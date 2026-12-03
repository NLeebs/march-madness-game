import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as postSeason } from "@/app/api/season/route";
import { POST as postSimulation } from "@/app/api/bracket/simulation/route";
import { buildRoundOneMatchups } from "@/src/functions/tournament/buildRoundOneMatchups";
import { seedTournament } from "@/src/functions/tournament/seedTournament";
import { buildLeague, chalkPicks } from "@/tests/factories";

const mockPlaySeason = vi.fn();
const mockPlayTournament = vi.fn();
const mockCheck = vi.fn();
const mockCapture = vi.fn();

vi.mock("@/application/useCases", () => ({
  playSeason: (...args: unknown[]) => mockPlaySeason(...args),
  playTournament: (...args: unknown[]) => mockPlayTournament(...args),
}));
vi.mock("@/utils/api/getSessionUserId", () => ({
  getSessionUserId: () => Promise.resolve(null),
}));
vi.mock("@/utils/api/allowedOrigins", () => ({
  getAllowedOrigins: () => ["http://localhost:3000"],
}));
vi.mock("@/utils/api/fieldToken", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/api/fieldToken")>()),
  verifyFieldToken: vi.fn(),
}));
vi.mock("@/infrastructure/db/RateLimitRepository", () => ({
  RateLimitRepository: class {
    check(...args: unknown[]) {
      return mockCheck(...args);
    }
  },
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: (...args: unknown[]) => mockCapture(...args),
}));

const YEAR_ID = "123e4567-e89b-42d3-a456-426614174000";

const league = buildLeague();
const teamNames = Object.values(league.teamStats).flatMap((conf) =>
  Object.keys(conf)
);
const field = {
  tournamentTeams: teamNames.slice(0, 60),
  playinTeams: {
    elevenSeeds: teamNames.slice(60, 64),
    sixteenSeeds: teamNames.slice(64, 68),
  },
};

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${url}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

describe("rate limiter failing open", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("GAME_SIGNING_SECRET", "s".repeat(40));
    mockCheck.mockRejectedValue(new Error("Failed to check rate limit: down"));
  });

  it("POST /api/season still succeeds", async () => {
    mockPlaySeason.mockResolvedValue({ yearId: YEAR_ID, fieldToken: "t" });

    const response = await postSeason(post("/api/season", { yearId: YEAR_ID }));

    expect(response.status).toBe(200);
    expect(mockPlaySeason).toHaveBeenCalledTimes(1);
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });

  it("POST /api/bracket/simulation still succeeds", async () => {
    mockPlayTournament.mockResolvedValue({ bracketId: "b" });
    const picks = chalkPicks(
      buildRoundOneMatchups(
        seedTournament(field.tournamentTeams),
        field.playinTeams
      )
    );

    const response = await postSimulation(
      post("/api/bracket/simulation", { fieldToken: "signed.token", picks })
    );

    expect(response.status).toBe(201);
    expect(mockPlayTournament).toHaveBeenCalledTimes(1);
    // The limits before the save, then counting the saved bracket; both fail open.
    expect(mockCheck).toHaveBeenCalledTimes(2);
  });
});
