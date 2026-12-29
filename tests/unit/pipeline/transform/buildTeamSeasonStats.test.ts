import { describe, expect, it } from "vitest";
import type { CbbdGame, CbbdTeam, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import { buildTeamSeasonStats, TransformError } from "@/pipeline/transform";
import { buildCbbdBoxScorePair, buildCbbdGame } from "@/tests/factories";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";
import { deepFreeze } from "@/tests/unit/functions/tournament/deepFreeze";

const UNTIL = "2026-03-01T00:00:00.000Z";
const team = (id: number, school: string): CbbdTeam => ({ ...teams2026[0], id, school });
const TEAMS = [team(3, "Cedar"), team(1, "Alder"), team(2, "Birch")];

const day = (date: number) => new Date(Date.UTC(2025, 11, date)).toISOString();
/** Alder beats Birch, wins at Cedar, Birch beats Cedar at a neutral site, Birch wins at Alder. */
const GAMES: CbbdGame[] = [
  buildCbbdGame({ id: 11, startDate: day(1), homeTeamId: 1, awayTeamId: 2 }),
  buildCbbdGame({ id: 12, startDate: day(2), homeTeamId: 3, awayTeamId: 1, homePoints: 66, awayPoints: 76 }),
  buildCbbdGame({ id: 13, startDate: day(3), homeTeamId: 2, awayTeamId: 3, neutralSite: true }),
  buildCbbdGame({ id: 14, startDate: day(4), homeTeamId: 1, awayTeamId: 2, homePoints: 66, awayPoints: 76 }),
];
const boxesOf = (games: CbbdGame[]) => games.flatMap(buildCbbdBoxScorePair);

function build(input: { teams?: CbbdTeam[]; games?: CbbdGame[]; boxScores?: CbbdTeamBoxScore[] } = {}) {
  const { teams = TEAMS, games = GAMES, boxScores = boxesOf(games) } = input;
  return buildTeamSeasonStats({ teams, games, boxScores, until: UNTIL });
}

function problemsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof TransformError) return error.problems;
    throw error;
  }
  throw new Error("expected a TransformError");
}

/** The default boxes, with every row of `teamId` edited. */
function boxesWith(teamId: number, change: (row: CbbdTeamBoxScore) => void): CbbdTeamBoxScore[] {
  const boxes = boxesOf(GAMES);
  boxes.filter((row) => row.teamId === teamId).forEach(change);
  return boxes;
}

describe("buildTeamSeasonStats", () => {
  it("returns one entry per team, in the order given, with its ranks", () => {
    const ranks = build().teams.map(({ cbbdTeamId, rpi_rank, schedule_strength_rank }) => [
      cbbdTeamId,
      rpi_rank,
      schedule_strength_rank,
    ]);

    expect(ranks).toEqual([
      [3, 3, 3],
      [1, 2, 1],
      [2, 1, 1],
    ]);
  });

  it("rounds possessions to 1 decimal and percentages to 3, in the database's columns", () => {
    // Cedar lost both games, so its numbers are the default losing side's.
    expect(build().teams[0]).toEqual({
      cbbdTeamId: 3,
      gamesCounted: 2,
      possessions: 69,
      rpi_rank: 3,
      schedule_strength_rank: 3,
      three_point_pct: 0.3, // 6 / 20
      two_point_pct: 0.474, // 18 / 38
      free_throw_pct: 0.75, // 12 / 16
      two_point_attempt_pct: 0.655, // 38 / 58
      offensive_rebound_pct: 0.265, // 9 / (9 + 25)
      draw_foul_pct: 0.226, // 18 / (58 + 0.475 x 16 + 14)
      defensive_rebound_pct: 0.706, // 24 / (24 + 10)
      opp_three_point_pct: 0.35,
      opp_two_point_pct: 0.5,
      cause_turnover_pct: 0.147, // 12 / (60 + 0.475 x 20 + 12)
      commit_foul_pct: 0.209,
    });
  });

  it("rounds an average that isn't a whole tenth", () => {
    const boxScores = boxesOf(GAMES);
    const row = boxScores.find((box) => box.gameId === 11 && box.teamId === 1);
    if (row) row.teamStats.possessions = 70; // (70 + 68 + 69) / 3 = 69; Birch: (69 + 68 + 68) / 3 = 68.33

    expect(build({ boxScores }).teams.map((entry) => entry.possessions)).toEqual([69, 69, 68.3]);
  });

  it("counts games and rows without possessions", () => {
    const boxScores = boxesOf(GAMES);
    boxScores[0].teamStats.possessions = null;

    expect(build({ boxScores })).toMatchObject({ gamesCounted: 4, rowsWithoutPossessions: 1 });
  });

  it("tallies games that should have started but aren't final, without failing", () => {
    const late = buildCbbdGame({ id: 15, startDate: day(5), status: "in_progress" });

    expect(build({ games: [...GAMES, late] })).toMatchObject({ gamesCounted: 4, gamesNotFinal: 1 });
  });

  it("leaves a game with a late box score out of the stats and the ranks", () => {
    const boxScores = boxesOf(GAMES).filter((row) => !(row.gameId === 14 && row.teamId === 2));

    expect(build({ boxScores })).toEqual({
      ...build({ games: GAMES.filter((game) => game.id !== 14) }),
      leftOut: [{ id: 14, startDate: day(4), homeTeamId: 1, awayTeamId: 2, reason: "no box score yet" }],
    });
  });

  it("lists games without a score and games without a box score by start date", () => {
    const games = [
      ...GAMES,
      buildCbbdGame({ id: 16, startDate: day(6), homeTeamId: 1, awayTeamId: 3 }),
      buildCbbdGame({ id: 15, startDate: day(5), homePoints: null }),
    ];
    const boxScores = boxesOf(games.filter((game) => game.id !== 16 && game.id !== 14));

    const { leftOut, gamesCounted } = build({ games, boxScores });

    expect(leftOut.map(({ id, reason }) => [id, reason])).toEqual([
      [14, "no box score yet"],
      [15, "no final score yet"],
      [16, "no box score yet"],
    ]);
    expect(gamesCounted).toBe(3);
  });

  it("lists every problem in one error", () => {
    const games = GAMES.map((game) => (game.id === 11 ? { ...game, awayPoints: 76 } : game));
    const boxes = boxesOf(GAMES);
    const boxScores = [...boxes, ...boxes.filter((row) => row.gameId === 13 && row.teamId === 3)];

    const problems = problemsOf(() => build({ games, boxScores }));

    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/game 11/);
    expect(problems[1]).toMatch(/game 13.*team 3/);
  });

  it("names a team with no game that counts", () => {
    const problems = problemsOf(() => build({ teams: [...TEAMS, team(4, "Dogwood")] }));

    expect(problems).toEqual([expect.stringMatching(/Dogwood.*no game/)]);
  });

  it("names a team with no possessions", () => {
    const boxScores = boxesWith(3, (row) => {
      row.teamStats.possessions = null;
    });

    expect(problemsOf(() => build({ boxScores }))).toEqual([expect.stringMatching(/Cedar.*possessions/)]);
  });

  it("names a team and the stat it can't compute", () => {
    const boxScores = boxesWith(1, (row) => {
      const { threePointFieldGoals: threes, freeThrows } = row.teamStats;
      const points = 3 * (threes.made ?? 0);
      row.teamStats.freeThrows = {
        made: (freeThrows.made ?? 0) + points,
        attempted: (freeThrows.attempted ?? 0) + points,
      };
      row.teamStats.threePointFieldGoals = { made: 0, attempted: 0 };
    });

    expect(problemsOf(() => build({ boxScores }))).toEqual([expect.stringMatching(/Alder.*three_point_pct/)]);
  });

  it("names the teams it can't rank", () => {
    const games = [
      ...GAMES,
      buildCbbdGame({ id: 15, startDate: day(5), homeTeamId: 4, awayTeamId: 5 }),
    ];
    const problems = problemsOf(() =>
      build({ games, teams: [...TEAMS, team(4, "Dogwood"), team(5, "Elm")] }),
    );

    expect(problems).toEqual([expect.stringMatching(/Dogwood.*rank/), expect.stringMatching(/Elm.*rank/)]);
  });

  it("refuses a season without teams", () => {
    expect(problemsOf(() => build({ teams: [] }))).toEqual([expect.stringMatching(/no Division I teams/)]);
  });

  it("doesn't change its input", () => {
    const input = deepFreeze({ teams: TEAMS, games: GAMES, boxScores: boxesOf(GAMES), until: UNTIL });

    expect(() => buildTeamSeasonStats(input)).not.toThrow();
  });
});
