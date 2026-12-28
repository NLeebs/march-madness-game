import { describe, expect, it } from "vitest";
import {
  cbbdConferencesSchema,
  cbbdGameSchema,
  cbbdInfoSchema,
  cbbdTeamBoxScoreSchema,
  cbbdTeamSchema,
  cbbdTeamsSchema,
} from "@/pipeline/sources/cbbd";
import { buildCbbdBoxScore, buildCbbdGame } from "@/tests/factories";
import conferences from "@/tests/fixtures/cbbd/conferences.json";
import info from "@/tests/fixtures/cbbd/info.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";
import teams2027 from "@/tests/fixtures/cbbd/teams-2027.json";

const siena = teams2027[0];

describe("CBBD schemas", () => {
  it("parses each recorded fixture", () => {
    expect(cbbdTeamsSchema.parse(teams2026)).toEqual(teams2026);
    expect(cbbdTeamsSchema.parse(teams2027)).toEqual(teams2027);
    expect(cbbdConferencesSchema.parse(conferences)).toEqual(conferences);
    expect(cbbdInfoSchema.parse(info)).toEqual({
      tierName: "Free",
      monthlyLimit: 1000,
      remainingCalls: 1000,
      usedCalls: 0,
      resetAt: "2027-01-01T00:00:00.000Z",
    });
  });

  it("has 365 teams in 32 conferences in 2027", () => {
    const teams = cbbdTeamsSchema.parse(teams2027);

    expect(teams).toHaveLength(365);
    expect(new Set(teams.map((team) => team.conference)).size).toBe(32);
  });

  it("names the missing field of a team without a school", () => {
    const result = cbbdTeamSchema.safeParse({ ...siena, school: undefined });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["school"]]);
  });

  it("drops fields we don't read", () => {
    const parsed = cbbdTeamSchema.parse({
      ...siena,
      logos: ["https://example.com/logo.png"],
      currentVenue: "MVP Arena",
    });

    expect(parsed).toEqual(siena);
  });

  it("keeps only the fields we read of a game", () => {
    const game = buildCbbdGame();

    expect(cbbdGameSchema.parse({ ...game, venue: "MVP Arena" })).toEqual(game);
  });

  it("keeps only the fields we read of a box score", () => {
    const box = buildCbbdBoxScore();
    const raw = { ...box, pace: 67.3, teamStats: { ...box.teamStats, assists: 14 } };

    expect(cbbdTeamBoxScoreSchema.parse(raw)).toEqual(box);
  });

  it("accepts a game without points and a box score without counts", () => {
    const game = buildCbbdGame({ status: "scheduled", homePoints: null, awayPoints: null });
    const box = buildCbbdBoxScore();
    box.teamStats.possessions = null;
    box.teamStats.fieldGoals = { made: null, attempted: null };

    expect(cbbdGameSchema.parse(game)).toEqual(game);
    expect(cbbdTeamBoxScoreSchema.parse(box)).toEqual(box);
  });

  it.each([{ status: "finished" }, { seasonType: "playoffs" }, { startDate: "soon" }])(
    "rejects a game with %j",
    (change) => {
      expect(cbbdGameSchema.safeParse({ ...buildCbbdGame(), ...change }).success).toBe(false);
    },
  );
});
