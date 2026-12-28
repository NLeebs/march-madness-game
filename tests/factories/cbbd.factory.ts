import type { CbbdBoxScoreSide, CbbdGame, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";

/** A final regular-season game: team 1 beats team 2 at home, 76-66, the score of the box scores below. */
export function buildCbbdGame(overrides: Partial<CbbdGame> = {}): CbbdGame {
  return {
    id: 1,
    startDate: "2025-12-01T00:00:00.000Z",
    seasonType: "regular",
    status: "final",
    neutralSite: false,
    homeTeamId: 1,
    awayTeamId: 2,
    homePoints: 76,
    awayPoints: 66,
    ...overrides,
  };
}

/** 76 points. */
const WINNER: CbbdBoxScoreSide = {
  fieldGoals: { made: 27, attempted: 60 },
  twoPointFieldGoals: { made: 20, attempted: 40 },
  threePointFieldGoals: { made: 7, attempted: 20 },
  freeThrows: { made: 15, attempted: 20 },
  rebounds: { offensive: 10, defensive: 25 },
  turnovers: { total: 12 },
  fouls: { total: 18 },
  possessions: 68,
};

/** 66 points. */
const LOSER: CbbdBoxScoreSide = {
  fieldGoals: { made: 24, attempted: 58 },
  twoPointFieldGoals: { made: 18, attempted: 38 },
  threePointFieldGoals: { made: 6, attempted: 20 },
  freeThrows: { made: 12, attempted: 16 },
  rebounds: { offensive: 9, defensive: 24 },
  turnovers: { total: 14 },
  fouls: { total: 17 },
  possessions: 69,
};

/** Team 1's row for `buildCbbdGame()`. */
export function buildCbbdBoxScore(overrides: Partial<CbbdTeamBoxScore> = {}): CbbdTeamBoxScore {
  return {
    gameId: 1,
    teamId: 1,
    opponentId: 2,
    startDate: "2025-12-01T00:00:00.000Z",
    teamStats: structuredClone(WINNER),
    opponentStats: structuredClone(LOSER),
    ...overrides,
  };
}

/** Both rows of a game, the home team's first. The winner has the 76-point side. */
export function buildCbbdBoxScorePair(game: CbbdGame): CbbdTeamBoxScore[] {
  const { id: gameId, startDate, homeTeamId, awayTeamId } = game;
  const homeWon = (game.homePoints ?? 0) > (game.awayPoints ?? 0);
  const row = (teamId: number, opponentId: number, won: boolean) =>
    buildCbbdBoxScore({
      gameId,
      startDate,
      teamId,
      opponentId,
      teamStats: structuredClone(won ? WINNER : LOSER),
      opponentStats: structuredClone(won ? LOSER : WINNER),
    });
  return [row(homeTeamId, awayTeamId, homeWon), row(awayTeamId, homeTeamId, !homeWon)];
}
