// CBBD's 2026 season, recorded 2026-12-28. The expected values come from a separate Python
// calculation on the full recording, not from the code under test.
import type { CbbdBoxScoreSide, CbbdGame, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import boxScores from "./box-scores-2026.json";
import expected from "./expected-2026.json";
import games from "./games-2026.json";

/** The end of Selection Sunday, US Eastern time. */
export const SELECTION_SUNDAY_2026 = "2026-03-16T03:59:59.000Z";

/** Teams whose box scores are recorded: Duke, Florida A&M, Miami (OH) and Delaware State. */
export const FIXTURE_TEAM_IDS = [72, 85, 167, 67];

type GameRow = [
  id: number,
  startDate: string,
  seasonType: CbbdGame["seasonType"],
  status: CbbdGame["status"],
  neutralSite: boolean,
  homeTeamId: number,
  awayTeamId: number,
  homePoints: number | null,
  awayPoints: number | null,
];

/** Every game of the season, postponed, cancelled and postseason ones included. */
export const games2026: CbbdGame[] = (games as GameRow[]).map(
  ([id, startDate, seasonType, status, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints]) => ({
    id,
    startDate,
    seasonType,
    status,
    neutralSite,
    homeTeamId,
    awayTeamId,
    homePoints,
    awayPoints,
  }),
);

/** Both rows of every final regular-season game of the fixture teams. */
export const boxScores2026: CbbdTeamBoxScore[] = boxScores;

interface Expected2026 {
  /** By CBBD team id, through Selection Sunday, Division I games only: all 365 teams. */
  ranks: Record<string, { rpi_rank: number; schedule_strength_rank: number }>;
  /** The 12 box-score stats of the fixture teams, unrounded. */
  stats: Record<string, Record<string, number>>;
  /** CBBD's own totals of the fixture teams through Selection Sunday, non-Division I games included. */
  seasonTotals: Record<string, { games: number; teamStats: CbbdBoxScoreSide; opponentStats: CbbdBoxScoreSide }>;
}

export const expected2026: Expected2026 = expected;
