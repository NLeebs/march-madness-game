import { describe, expect, it } from "vitest";
import type { CbbdBoxScoreSide, CbbdGame, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import { boxScoreStats, selectGames, type CountedGame } from "@/pipeline/transform";
import { buildCbbdBoxScorePair, buildCbbdGame } from "@/tests/factories";
import {
  boxScores2026,
  expected2026,
  FIXTURE_TEAM_IDS,
  games2026,
  SELECTION_SUNDAY_2026,
} from "@/tests/fixtures/cbbd/season2026";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

const GAME = buildCbbdGame({ id: 41 });
const SECOND = buildCbbdGame({ id: 42, startDate: "2025-12-05T00:00:00.000Z" });

const counted = (...games: CbbdGame[]): CountedGame[] =>
  selectGames(games, new Set([1, 2]), "2026-03-01T00:00:00.000Z").games;

function statsOf(stats: ReturnType<typeof boxScoreStats>["stats"], teamId: number) {
  const row = stats.get(teamId);
  if (!row) throw new Error(`no stats for team ${teamId}`);
  return row;
}

/** Three of ten threes instead of seven of twenty, for the same 76 points. */
function threeOfTen(row: CbbdTeamBoxScore) {
  row.teamStats.threePointFieldGoals = { made: 3, attempted: 10 };
  row.teamStats.twoPointFieldGoals = { made: 26, attempted: 40 };
}

const pointsOf = ({ twoPointFieldGoals, threePointFieldGoals, freeThrows }: CbbdBoxScoreSide) =>
  2 * (twoPointFieldGoals.made ?? 0) + 3 * (threePointFieldGoals.made ?? 0) + (freeThrows.made ?? 0);

/** Two games between teams 1 and 2; `change` edits the second one's rows. */
function twoGames(change: (home: CbbdTeamBoxScore, away: CbbdTeamBoxScore) => void) {
  const [home, away] = buildCbbdBoxScorePair(SECOND);
  change(home, away);
  return boxScoreStats(counted(GAME, SECOND), [...buildCbbdBoxScorePair(GAME), home, away]);
}

/** The season's games among `teamIds` that involve a fixture team: the ones with recorded boxes. */
function fixtureGames(teamIds: Set<number>): CountedGame[] {
  return selectGames(games2026, teamIds, SELECTION_SUNDAY_2026).games.filter((game) =>
    FIXTURE_TEAM_IDS.some((id) => id === game.homeTeamId || id === game.awayTeamId),
  );
}

describe("boxScoreStats", () => {
  it("computes the 12 stats of a team from its own row", () => {
    const result = boxScoreStats(counted(GAME), buildCbbdBoxScorePair(GAME));

    const expected = {
      possessions: 68,
      three_point_pct: 7 / 20,
      two_point_pct: 20 / 40,
      free_throw_pct: 15 / 20,
      two_point_attempt_pct: 40 / 60,
      offensive_rebound_pct: 10 / (10 + 24),
      defensive_rebound_pct: 25 / (25 + 9),
      opp_three_point_pct: 6 / 20,
      opp_two_point_pct: 18 / 38,
      cause_turnover_pct: 14 / (58 + 0.475 * 16 + 14),
      commit_foul_pct: 18 / (58 + 0.475 * 16 + 14),
      draw_foul_pct: 17 / (60 + 0.475 * 20 + 12),
    };
    const stats = statsOf(result.stats, 1);
    expect(Object.keys(stats).sort()).toEqual(Object.keys(expected).sort());
    for (const [name, value] of Object.entries(expected)) {
      expect(stats[name as keyof typeof stats], name).toBeCloseTo(value, 12);
    }
    expect(statsOf(result.stats, 2).three_point_pct).toBeCloseTo(6 / 20, 12);
    expect(result.gamesCounted).toEqual(new Map([[1, 1], [2, 1]]));
    expect(result.problems).toEqual([]);
  });

  it("divides sums, not averages of games", () => {
    const { stats } = twoGames((home) => {
      threeOfTen(home);
    });

    expect(statsOf(stats, 1).three_point_pct).toBeCloseTo(10 / 30, 12);
  });

  it.each([null, 0])("skips a game with %j possessions for possessions only", (possessions) => {
    const { stats, gamesCounted, rowsWithoutPossessions, problems } = twoGames((home) => {
      home.teamStats.possessions = possessions;
      threeOfTen(home);
    });

    expect(statsOf(stats, 1).possessions).toBe(68);
    expect(statsOf(stats, 1).three_point_pct).toBeCloseTo(10 / 30, 12);
    expect(gamesCounted.get(1)).toBe(2);
    expect(rowsWithoutPossessions).toBe(1);
    expect(problems).toEqual([]);
  });

  it("averages possessions over games", () => {
    const { stats } = twoGames((home) => {
      home.teamStats.possessions = 71;
    });

    expect(statsOf(stats, 1).possessions).toBe(69.5);
  });

  it("gives NaN possessions to a team with none", () => {
    const [home, away] = buildCbbdBoxScorePair(GAME);
    home.teamStats.possessions = null;

    expect(statsOf(boxScoreStats(counted(GAME), [home, away]).stats, 1).possessions).toBeNaN();
  });

  it("ignores rows of games that don't count", () => {
    const boxes = [...buildCbbdBoxScorePair(GAME), ...buildCbbdBoxScorePair(SECOND)];

    expect(boxScoreStats(counted(GAME), boxes)).toEqual(
      boxScoreStats(counted(GAME), buildCbbdBoxScorePair(GAME)),
    );
  });

  describe("stops on a contradiction", () => {
    function resultWith(change: (rows: CbbdTeamBoxScore[]) => CbbdTeamBoxScore[]) {
      return boxScoreStats(counted(GAME), change(buildCbbdBoxScorePair(GAME)));
    }

    it("two rows for one team", () => {
      const { problems, leftOut } = resultWith((rows) => [...rows, rows[0]]);

      expect(problems).toEqual([expect.stringMatching(/game 41.*team 1/)]);
      expect(leftOut).toEqual([]);
    });

    it("a row that names another opponent", () => {
      const { problems, leftOut } = resultWith(([home, away]) => [{ ...home, opponentId: 9 }, away]);

      expect(problems).toEqual([expect.stringMatching(/game 41.*team 1/)]);
      expect(leftOut).toEqual([]);
    });

    it("also when the other team's row is late", () => {
      const { problems, leftOut } = resultWith(([home]) => [home, home]);

      expect(problems).toEqual([expect.stringMatching(/game 41.*team 1/)]);
      expect(leftOut).toEqual([]);
    });
  });

  describe("leaves out, for both teams, a game with", () => {
    /** Two games; `change` edits the second one's rows, and that game must be left out. */
    function expectLeftOut(change: (rows: CbbdTeamBoxScore[]) => CbbdTeamBoxScore[], reason: RegExp) {
      const result = boxScoreStats(counted(GAME, SECOND), [
        ...buildCbbdBoxScorePair(GAME),
        ...change(buildCbbdBoxScorePair(SECOND)),
      ]);

      expect(result.leftOut).toEqual([
        {
          id: 42,
          startDate: SECOND.startDate,
          homeTeamId: 1,
          awayTeamId: 2,
          reason: expect.stringMatching(reason),
        },
      ]);
      expect({ ...result, leftOut: [] }).toEqual(boxScoreStats(counted(GAME), buildCbbdBoxScorePair(GAME)));
      expect(result.gamesCounted).toEqual(new Map([[1, 1], [2, 1]]));
      expect(result.problems).toEqual([]);
    }

    it.each([
      ["home", 0],
      ["away", 1],
    ])("no %s row", (_, index) => {
      expectLeftOut((rows) => rows.filter((_row, i) => i !== index), /^no box score yet$/);
    });

    it("no rows", () => {
      expectLeftOut(() => [], /^no box score yet$/);
    });

    it("a late row and another without possessions, which isn't tallied", () => {
      expectLeftOut(([home]) => {
        home.teamStats.possessions = null;
        return [home];
      }, /^no box score yet$/);
    });

    it.each<["teamStats" | "opponentStats", string, (side: CbbdBoxScoreSide) => void]>([
      ["teamStats", "field goals", (side) => (side.fieldGoals.attempted = null)],
      ["teamStats", "twos", (side) => (side.twoPointFieldGoals.made = null)],
      ["teamStats", "threes", (side) => (side.threePointFieldGoals.attempted = null)],
      ["teamStats", "free throws", (side) => (side.freeThrows.made = null)],
      ["teamStats", "offensive rebounds", (side) => (side.rebounds.offensive = null)],
      ["opponentStats", "defensive rebounds", (side) => (side.rebounds.defensive = null)],
      ["opponentStats", "turnovers", (side) => (side.turnovers.total = null)],
      ["opponentStats", "fouls", (side) => (side.fouls.total = null)],
      ["teamStats", "defensive rebounds (0)", (side) => (side.rebounds.defensive = 0)],
      ["opponentStats", "defensive rebounds (0)", (side) => (side.rebounds.defensive = 0)],
      ["teamStats", "fouls (0)", (side) => (side.fouls.total = 0)],
      ["opponentStats", "fouls (0)", (side) => (side.fouls.total = 0)],
    ])("%s without %s", (who, _, erase) => {
      expectLeftOut(([home, away]) => {
        erase(home[who]);
        return [home, away];
      }, /^incomplete box score$/);
    });

    it("only the away row incomplete", () => {
      expectLeftOut(([home, away]) => {
        away.teamStats.fouls.total = null;
        return [home, away];
      }, /^incomplete box score$/);
    });

    it("no turnovers on either side", () => {
      expectLeftOut(([home, away]) => {
        home.teamStats.turnovers.total = 0;
        home.opponentStats.turnovers.total = 0;
        return [home, away];
      }, /^incomplete box score$/);
    });

    it("a box score that is still all zeros", () => {
      const zeros = { made: 0, attempted: 0 };
      const empty: CbbdBoxScoreSide = {
        fieldGoals: zeros,
        twoPointFieldGoals: zeros,
        threePointFieldGoals: zeros,
        freeThrows: zeros,
        rebounds: { offensive: 0, defensive: 0 },
        turnovers: { total: 0 },
        fouls: { total: 0 },
        possessions: 0,
      };
      expectLeftOut(([home, away]) => [{ ...home, teamStats: empty }, away], /^incomplete box score$/);
    });
  });

  it.each(["teamStats", "opponentStats"] as const)("accepts no turnovers in %s alone", (who) => {
    const [home, away] = buildCbbdBoxScorePair(GAME);
    home[who].turnovers.total = 0;

    expect(boxScoreStats(counted(GAME), [home, away]).problems).toEqual([]);
  });

  describe("compares the box score's points with the final score", () => {
    /** The home row's points are `gap` away from the final score. */
    function resultWithGap(side: "teamStats" | "opponentStats", gap: number) {
      const [home, away] = buildCbbdBoxScorePair(GAME);
      const { made, attempted } = home[side].freeThrows;
      home[side].freeThrows = { made: (made ?? 0) + gap, attempted };
      return boxScoreStats(counted(GAME), [home, away]);
    }

    // CBBD's own data is 2 points off in 9 of 2026's 11,294 rows.
    it.each([-5, -2, 2, 5])("accepts a gap of %i", (gap) => {
      expect(resultWithGap("teamStats", gap)).toMatchObject({ problems: [], leftOut: [] });
    });

    it.each<["teamStats" | "opponentStats", number]>([
      ["teamStats", -6],
      ["teamStats", 6],
      ["opponentStats", -6],
    ])("leaves out a half-filled box score (%s, %i)", (side, gap) => {
      const { problems, leftOut, gamesCounted } = resultWithGap(side, gap);

      expect(problems).toEqual([]);
      expect(leftOut).toEqual([
        expect.objectContaining({ id: 41, reason: expect.stringMatching(/box score has \d+-\d+ points/) }),
      ]);
      expect(gamesCounted).toEqual(new Map());
    });
  });

  describe("on the 2026 season", () => {
    it("matches the separately calculated stats", () => {
      const games = fixtureGames(new Set(teams2026.map((team) => team.id)));
      const { stats, problems } = boxScoreStats(games, boxScores2026);

      expect(problems).toEqual([]);
      for (const teamId of FIXTURE_TEAM_IDS) {
        const expected = expected2026.stats[teamId];
        const actual: Record<string, number> = statsOf(stats, teamId);
        expect(Object.keys(expected)).toHaveLength(12);
        for (const name of Object.keys(expected)) {
          expect(actual[name], `${teamId} ${name}`).toBeCloseTo(expected[name], 9);
        }
      }
    });

    it("adds up to CBBD's own season totals when every opponent counts", () => {
      const everyone = new Set(boxScores2026.map((row) => row.teamId));
      const { stats, gamesCounted } = boxScoreStats(fixtureGames(everyone), boxScores2026);

      for (const teamId of FIXTURE_TEAM_IDS) {
        const { games, teamStats, opponentStats } = expected2026.seasonTotals[teamId];
        const [home, away] = buildCbbdBoxScorePair(GAME);
        const totals = [
          { ...home, teamStats, opponentStats },
          { ...away, teamStats: opponentStats, opponentStats: teamStats },
        ];
        const season = {
          ...counted(GAME)[0],
          homePoints: pointsOf(teamStats),
          awayPoints: pointsOf(opponentStats),
        };
        const { stats: fromTotals } = boxScoreStats([season], totals);
        const { possessions: _actual, ...actual } = statsOf(stats, teamId);
        const { possessions: _expected, ...expected } = statsOf(fromTotals, 1);

        expect(gamesCounted.get(teamId)).toBe(games);
        expect(actual).toEqual(expected);
      }
    });
  });
});
