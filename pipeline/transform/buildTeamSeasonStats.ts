import type { TeamSeasonStatsSupabase } from "@/models/appStatsData";
import type { CbbdGame, CbbdTeam, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import { boxScoreStats, type BoxScoreStats } from "./boxScoreStats";
import { computeRatings, rankByValue, type TeamRating } from "./rpi";
import { selectGames, type LeftOutGame } from "./selectGames";
import { TransformError } from "./TransformError";

/** The stat columns of `team_season_stats`. */
export type TeamStatColumns = Omit<TeamSeasonStatsSupabase, "snapshot_id" | "team_id">;
export type TeamSeasonStatsEntry = TeamStatColumns & { cbbdTeamId: number; gamesCounted: number };

export interface TeamSeasonStatsInput {
  /** The season's Division I teams, from CBBD's `/teams`. */
  teams: CbbdTeam[];
  games: CbbdGame[];
  boxScores: CbbdTeamBoxScore[];
  /** The last start time that counts, as an ISO timestamp. */
  until: string;
}

/** As many decimals as `team_season_stats` holds: one for possessions, three for percentages. */
function roundStats(stats: BoxScoreStats): BoxScoreStats {
  const rounded = { ...stats };
  for (const name of Object.keys(stats) as (keyof BoxScoreStats)[]) {
    rounded[name] = Number(stats[name].toFixed(name === "possessions" ? 1 : 3));
  }
  return rounded;
}

/**
 * Turns a season of CBBD data into one row of stats and ranks per Division I team. Throws a
 * `TransformError` rather than return a season with a wrong or missing number. Problems in the
 * source data come first, on their own: they would show up again as problems of every team involved.
 */
export function buildTeamSeasonStats({ teams, games: allGames, boxScores, until }: TeamSeasonStatsInput): {
  teams: TeamSeasonStatsEntry[];
  /** The games the stats and the ranks are made of. */
  gamesCounted: number;
  /** Final games whose score or box score isn't complete yet, by start date. */
  leftOut: LeftOutGame[];
  /** Games that should have started but CBBD doesn't list as final: missing from the stats. */
  gamesNotFinal: number;
  rowsWithoutPossessions: number;
} {
  if (teams.length === 0) throw new TransformError(["the season has no Division I teams"]);

  const divisionOneIds = new Set(teams.map((team) => team.id));
  const selected = selectGames(allGames, divisionOneIds, until);
  const { stats, gamesCounted, rowsWithoutPossessions, ...boxes } = boxScoreStats(selected.games, boxScores);
  const dataProblems = [...selected.problems, ...boxes.problems];
  if (dataProblems.length > 0) throw new TransformError(dataProblems);

  // Before the ranks, so they describe the same games as the stats.
  const lateIds = new Set(boxes.leftOut.map((game) => game.id));
  const games = selected.games.filter((game) => !lateIds.has(game.id));
  const leftOut = [...selected.leftOut, ...boxes.leftOut].sort(
    (a, b) => Date.parse(a.startDate) - Date.parse(b.startDate) || a.id - b.id,
  );

  const ratings = computeRatings(games);
  const ranksBy = (value: (rating: TeamRating) => number) =>
    rankByValue(new Map([...ratings].map(([teamId, rating]) => [teamId, value(rating)])));
  const rpiRanks = ranksBy((rating) => rating.rpi);
  const scheduleRanks = ranksBy((rating) => rating.scheduleStrength);

  const problems: string[] = [];
  const entries: TeamSeasonStatsEntry[] = [];
  for (const { id, school } of teams) {
    const teamStats = stats.get(id);
    const rating = ratings.get(id);
    const rpiRank = rpiRanks.get(id);
    const scheduleRank = scheduleRanks.get(id);
    if (!teamStats || !rating || rpiRank === undefined || scheduleRank === undefined) {
      problems.push(`${school}: no game that counts`);
      continue;
    }
    const missing = Object.entries(teamStats).filter(([, value]) => !Number.isFinite(value));
    if (missing.length > 0) {
      problems.push(`${school}: can't compute ${missing.map(([name]) => name).join(", ")}`);
    }
    if (!Number.isFinite(rating.rpi) || !Number.isFinite(rating.scheduleStrength)) {
      problems.push(`${school}: can't rank, its opponents played nobody else`);
    }
    entries.push({
      cbbdTeamId: id,
      gamesCounted: gamesCounted.get(id) ?? 0,
      ...roundStats(teamStats),
      rpi_rank: rpiRank,
      schedule_strength_rank: scheduleRank,
    });
  }
  if (problems.length > 0) throw new TransformError(problems);

  return {
    teams: entries,
    gamesCounted: games.length,
    leftOut,
    gamesNotFinal: selected.gamesNotFinal,
    rowsWithoutPossessions,
  };
}
