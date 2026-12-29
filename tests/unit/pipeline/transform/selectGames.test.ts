import { describe, expect, it } from "vitest";
import { selectGames, TransformError } from "@/pipeline/transform";
import type { CbbdGame } from "@/pipeline/sources/cbbd";
import { buildCbbdGame } from "@/tests/factories";
import { games2026, SELECTION_SUNDAY_2026 } from "@/tests/fixtures/cbbd/season2026";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

const DIVISION_ONE = new Set([1, 2, 3, 4]);
const UNTIL = "2026-03-01T00:00:00.000Z";
const select = (...games: CbbdGame[]) => selectGames(games, DIVISION_ONE, UNTIL);

describe("selectGames", () => {
  it("counts a final regular-season game between two Division I teams", () => {
    expect(select(buildCbbdGame({ id: 7, neutralSite: true }))).toEqual({
      games: [
        {
          id: 7,
          startDate: "2025-12-01T00:00:00.000Z",
          neutralSite: true,
          homeTeamId: 1,
          awayTeamId: 2,
          homePoints: 76,
          awayPoints: 66,
        },
      ],
      leftOut: [],
      problems: [],
      gamesNotFinal: 0,
    });
  });

  it.each<[string, Partial<CbbdGame>]>([
    ["a postponed game", { status: "postponed", homePoints: 0, awayPoints: 0 }],
    ["a cancelled game", { status: "cancelled", homePoints: 0, awayPoints: 0 }],
    ["a postseason game", { seasonType: "postseason" }],
    ["a preseason game", { seasonType: "preseason" }],
    ["a non-Division I away team", { awayTeamId: 999 }],
    ["a non-Division I home team", { homeTeamId: 999 }],
  ])("leaves out %s", (_, change) => {
    expect(select(buildCbbdGame(change))).toEqual({ games: [], leftOut: [], problems: [], gamesNotFinal: 0 });
  });

  describe("a game CBBD doesn't list as final yet", () => {
    const unfinished = { homePoints: null, awayPoints: null };

    it.each(["scheduled", "in_progress"] as const)("is left out and tallied when it should have started (%s)", (status) => {
      const game = buildCbbdGame({ ...unfinished, status, startDate: UNTIL });

      expect(select(game)).toEqual({ games: [], leftOut: [], problems: [], gamesNotFinal: 1 });
    });

    it.each<[string, Partial<CbbdGame>]>([
      ["starts after the end", { startDate: "2026-03-01T00:00:01.000Z" }],
      ["is a postseason game", { seasonType: "postseason" }],
      ["has a non-Division I team", { awayTeamId: 999 }],
    ])("isn't tallied when it %s", (_, change) => {
      expect(select(buildCbbdGame({ ...unfinished, status: "scheduled", ...change })).gamesNotFinal).toBe(0);
    });
  });

  it("counts a game starting exactly at the end and leaves out a later one", () => {
    const last = buildCbbdGame({ id: 1, startDate: UNTIL });
    const late = buildCbbdGame({ id: 2, startDate: "2026-03-01T00:00:01.000Z" });

    expect(select(last, late).games.map((game) => game.id)).toEqual([1]);
  });

  it("compares times, not text", () => {
    // 22:00 UTC the day before, so the game is later, though its text sorts first.
    const game = buildCbbdGame({ startDate: "2026-02-28T23:00:00.000Z" });

    expect(selectGames([game], DIVISION_ONE, "2026-03-01T00:00:00+02:00").games).toEqual([]);
  });

  it.each(["", "soon"])("refuses %j as the end", (until) => {
    expect(() => selectGames([buildCbbdGame()], DIVISION_ONE, until)).toThrow(TransformError);
  });

  it.each<[string, Partial<CbbdGame>]>([
    ["home", { homePoints: null }],
    ["away", { awayPoints: null }],
  ])("leaves out a final game without %s points, and says why", (_, change) => {
    const { games, leftOut, problems } = select(buildCbbdGame({ id: 41, ...change }));

    expect(games).toEqual([]);
    expect(leftOut).toEqual([
      {
        id: 41,
        startDate: "2025-12-01T00:00:00.000Z",
        homeTeamId: 1,
        awayTeamId: 2,
        reason: "no final score yet",
      },
    ]);
    expect(problems).toEqual([]);
  });

  it("reports a tie and doesn't count it", () => {
    const { games, leftOut, problems } = select(buildCbbdGame({ id: 41, homePoints: 66 }));

    expect(games).toEqual([]);
    expect(leftOut).toEqual([]);
    expect(problems).toEqual([expect.stringContaining("41")]);
  });

  it("reports a game listed twice when neither has a score", () => {
    const { leftOut, problems } = select(
      buildCbbdGame({ id: 41, homePoints: null }),
      buildCbbdGame({ id: 41, homePoints: null }),
    );

    expect(leftOut).toHaveLength(1);
    expect(problems).toEqual([expect.stringContaining("41")]);
  });

  it("reports a game listed twice, and counts it once", () => {
    const { games, problems } = select(buildCbbdGame({ id: 41 }), buildCbbdGame({ id: 41 }));

    expect(games).toHaveLength(1);
    expect(problems).toEqual([expect.stringContaining("41")]);
  });

  it("reports the same game under two ids, whoever is listed at home", () => {
    const { games, problems } = select(
      buildCbbdGame({ id: 41 }),
      buildCbbdGame({ id: 42, homeTeamId: 2, awayTeamId: 1, homePoints: 60, awayPoints: 70 }),
    );

    expect(games).toHaveLength(1);
    expect(problems).toEqual([expect.stringMatching(/41.*42|42.*41/)]);
  });

  it("allows two games between the same teams at different times", () => {
    const { games, problems } = select(
      buildCbbdGame({ id: 1 }),
      buildCbbdGame({ id: 2, startDate: "2025-12-02T00:00:00.000Z" }),
    );

    expect(games).toHaveLength(2);
    expect(problems).toEqual([]);
  });

  it("counts 5,647 games of the 2026 season", () => {
    const { games, problems, gamesNotFinal } = selectGames(
      games2026,
      new Set(teams2026.map((team) => team.id)),
      SELECTION_SUNDAY_2026,
    );

    expect(games2026).toHaveLength(6318);
    expect(games).toHaveLength(5647);
    expect(problems).toEqual([]);
    expect(gamesNotFinal).toBe(0);
  });
});
