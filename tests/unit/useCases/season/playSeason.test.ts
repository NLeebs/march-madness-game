import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createServerTiming } from "@/utils/api/serverTiming";
import { playSeason } from "@/application/useCases/season";
import { ValidationError } from "@/utils/errorHandling";
import { verifyFieldToken } from "@/utils/api/fieldToken";
import { expandSeason } from "@/src/functions/regularSeason/seasonWire";
import { buildLeague, splitConference } from "@/tests/factories";

const mocks = vi.hoisted(() => ({
  getTeamStatistics: vi.fn(),
  findBracketScoringRulesByYearId: vi.fn(),
}));

vi.mock("@/infrastructure/db/TournamentRepository", () => ({
  TournamentRepository: vi.fn().mockImplementation(function () {
    return {
      findBracketScoringRulesByYearId: mocks.findBracketScoringRulesByYearId,
    };
  }),
}));

vi.mock("@/application/useCases/team/GetTeamStatistics", () => ({
  getTeamStatistics: mocks.getTeamStatistics,
}));

const YEAR_ID = "123e4567-e89b-42d3-a456-426614174000";
const SNAP = "55555555-5555-4555-8555-555555555555";
const TEST_SECRET = "test-signing-secret-".padEnd(48, "0");
const league = buildLeague();

describe("playSeason", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: league.teamStats });
    mocks.findBracketScoringRulesByYearId.mockResolvedValue({ id: "rules" });
  });
  afterEach(() => {
    // unstubAllEnvs would also drop the secret stubbed in src/test-setup.ts
    vi.stubEnv("GAME_SIGNING_SECRET", TEST_SECRET);
  });

  it("unknown year (no scoring rules) is a ValidationError even when stats load", async () => {
    mocks.findBracketScoringRulesByYearId.mockResolvedValue(null);
    await expect(playSeason({ yearId: YEAR_ID })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("unknown year wins over a team-stats load failure", async () => {
    mocks.findBracketScoringRulesByYearId.mockResolvedValue(null);
    mocks.getTeamStatistics.mockRejectedValue(new Error("db down"));
    await expect(playSeason({ yearId: YEAR_ID })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("the token verifies and carries the selection's field and the yearId", async () => {
    const result = await playSeason({ yearId: YEAR_ID });
    const verified = verifyFieldToken(result.fieldToken);
    expect(verified.yearId).toBe(YEAR_ID);
    expect(result.yearId).toBe(YEAR_ID);
    expect(verified.field).toEqual({
      tournamentTeams: result.selection.field,
      playinTeams: {
        elevenSeeds: result.selection.elevenSeedPlayins,
        sixteenSeeds: result.selection.sixteenSeedPlayins,
      },
    });
  });

  it("the token names the snapshot the stats came from", async () => {
    const result = await playSeason({ yearId: YEAR_ID });
    expect(verifyFieldToken(result.fieldToken).snapshotId).toBe(SNAP);
  });

  it("a 32-conference league still signs a verifiable token (60 main-field teams)", async () => {
    const big = splitConference(buildLeague(), "conf01");
    mocks.getTeamStatistics.mockResolvedValue({ snapshotId: SNAP, stats: big.teamStats });
    const result = await playSeason({ yearId: YEAR_ID });
    const verified = verifyFieldToken(result.fieldToken);
    expect(verified.field.tournamentTeams).toHaveLength(60);
  }, 30000);

  it("no published snapshot surfaces as a ValidationError", async () => {
    mocks.getTeamStatistics.mockRejectedValue(new ValidationError("No published team stats for year x"));
    await expect(playSeason({ yearId: YEAR_ID })).rejects.toBeInstanceOf(ValidationError);
  });

  it("weeks expand to 30 weeks covering every team", async () => {
    const result = await playSeason({ yearId: YEAR_ID });
    const { weeks } = expandSeason(result, league.teamStats);
    expect(weeks).toHaveLength(30);
    const seen = new Set<string>();
    for (const week of weeks)
      for (const g of week) {
        seen.add(g.favoredTeam);
        seen.add(g.underdogTeam);
      }
    expect(seen.size).toBe(result.teams.length);
  }, 30000);

  it("a team-stats load failure is rethrown (server error)", async () => {
    mocks.getTeamStatistics.mockRejectedValue(new Error("db down"));
    const error = await playSeason({ yearId: YEAR_ID }).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ValidationError);
    expect(error.message).toBe("db down");
  });

  it("a missing secret rejects with a plain Error, not ValidationError", async () => {
    vi.stubEnv("GAME_SIGNING_SECRET", "");
    const error = await playSeason({ yearId: YEAR_ID }).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ValidationError);
  });

  it("records its phases and passes the recorder to the stats load", async () => {
    const timing = createServerTiming();
    await playSeason({ yearId: YEAR_ID }, timing);
    const names = timing.header().split(", ").map((e) => e.split(";")[0]);
    expect(names).toEqual(expect.arrayContaining(["rules", "sim", "sign", "total"]));
    expect(names.indexOf("sim")).toBeLessThan(names.indexOf("sign"));
    expect(mocks.getTeamStatistics).toHaveBeenCalledWith({ yearId: YEAR_ID }, timing);
  });
});
