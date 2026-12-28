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
  buildCbbdGame({ id: 12, startDate: day(2), homeTeamId: 3, awayTeamId: 1, homePoints: 60, awayPoints: 70 }),
  buildCbbdGame({ id: 13, startDate: day(3), homeTeamId: 2, awayTeamId: 3, neutralSite: true }),
  buildCbbdGame({ id: 14, startDate: day(4), homeTeamId: 1, awayTeamId: 2, homePoints: 60, awayPoints: 70 }),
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
    // Cedar is home once (team side) and away once (opponent side): sums of both default sides.
    expect(build().teams[0]).toEqual({
      cbbdTeamId: 3,
      gamesCounted: 2,
      possessions: 68.5,
      rpi_rank: 3,
      schedule_strength_rank: 3,
      three_point_pct: 0.325, // 13 / 40
      two_point_pct: 0.487, // 38 / 78
      free_throw_pct: 0.75, // 27 / 36
      two_point_attempt_pct: 0.661, // 78 / 118
      offensive_rebound_pct: 0.279, // 19 / (19 + 49)
      draw_foul_pct: 0.217, // 35 / (118 + 0.475 x 36 + 26)
      defensive_rebound_pct: 0.721, // 49 / (49 + 19)
      opp_three_point_pct: 0.325,
      opp_two_point_pct: 0.487,
      cause_turnover_pct: 0.161, // 26 / 161.1
      commit_foul_pct: 0.217,
    });
  });

  it("rounds an average that isn't a whole tenth", () => {
    const boxScores = boxesOf(GAMES);
    const row = boxScores.find((box) => box.gameId === 11 && box.teamId === 1);
    if (row) row.teamStats.possessions = 70; // (70 + 69 + 68) / 3 = 69; Birch: (69 + 68 + 69) / 3 = 68.67

    expect(build({ boxScores }).teams.map((entry) => entry.possessions)).toEqual([68.5, 69, 68.7]);
  });

  it("counts games and rows without possessions", () => {
    const boxScores = boxesOf(GAMES);
    boxScores[0].teamStats.possessions = null;

    expect(build({ boxScores })).toMatchObject({ gamesCounted: 4, rowsWithoutPossessions: 1 });
  });

  it("lists every problem in one error", () => {
    const games = GAMES.map((game) => (game.id === 11 ? { ...game, awayPoints: 70 } : game));
    const boxScores = boxesOf(GAMES).filter((row) => !(row.gameId === 13 && row.teamId === 3));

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
