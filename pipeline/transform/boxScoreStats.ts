import type { CbbdBoxScoreSide, CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import type { CountedGame, LeftOutGame } from "./selectGames";

/** The counts the stats are made of. */
const COUNTS = {
  fga: (side: CbbdBoxScoreSide) => side.fieldGoals.attempted,
  twoMade: (side: CbbdBoxScoreSide) => side.twoPointFieldGoals.made,
  twoTaken: (side: CbbdBoxScoreSide) => side.twoPointFieldGoals.attempted,
  threeMade: (side: CbbdBoxScoreSide) => side.threePointFieldGoals.made,
  threeTaken: (side: CbbdBoxScoreSide) => side.threePointFieldGoals.attempted,
  ftMade: (side: CbbdBoxScoreSide) => side.freeThrows.made,
  ftTaken: (side: CbbdBoxScoreSide) => side.freeThrows.attempted,
  offRebounds: (side: CbbdBoxScoreSide) => side.rebounds.offensive,
  defRebounds: (side: CbbdBoxScoreSide) => side.rebounds.defensive,
  turnovers: (side: CbbdBoxScoreSide) => side.turnovers.total,
  fouls: (side: CbbdBoxScoreSide) => side.fouls.total,
};

type CountName = keyof typeof COUNTS;
type Counts = Record<CountName, number>;
const COUNT_NAMES = Object.keys(COUNTS) as CountName[];

/** Most free throws come in pairs, so one ends 0.475 of a play (the value that fits 2026 best). */
const PLAYS_PER_FREE_THROW = 0.475;

const plays = (side: Counts) => side.fga + PLAYS_PER_FREE_THROW * side.ftTaken + side.turnovers;

const points = (side: Counts) => 2 * side.twoMade + 3 * side.threeMade + side.ftMade;

/**
 * How far a box score's points may be from the final score. CBBD is 2 off in a few rows; a bigger
 * gap means the box score was only partly filled in.
 */
const MAX_POINTS_GAP = 5;

interface TeamTotals {
  games: number;
  possessions: number;
  gamesWithPossessions: number;
  team: Counts;
  opponent: Counts;
}

export type BoxScoreStats = ReturnType<typeof statsOf>;

/** Ratios of sums over the team's games, unrounded. NaN where nothing was counted. */
function statsOf({ team, opponent, possessions, gamesWithPossessions }: TeamTotals) {
  return {
    possessions: possessions / gamesWithPossessions,
    three_point_pct: team.threeMade / team.threeTaken,
    two_point_pct: team.twoMade / team.twoTaken,
    free_throw_pct: team.ftMade / team.ftTaken,
    two_point_attempt_pct: team.twoTaken / team.fga,
    offensive_rebound_pct: team.offRebounds / (team.offRebounds + opponent.defRebounds),
    draw_foul_pct: opponent.fouls / plays(team),
    defensive_rebound_pct: team.defRebounds / (team.defRebounds + opponent.offRebounds),
    opp_three_point_pct: opponent.threeMade / opponent.threeTaken,
    opp_two_point_pct: opponent.twoMade / opponent.twoTaken,
    cause_turnover_pct: opponent.turnovers / plays(opponent),
    commit_foul_pct: team.fouls / plays(opponent),
  };
}

const noCounts = () => Object.fromEntries(COUNT_NAMES.map((name) => [name, 0])) as Counts;

/**
 * Null when a count is missing, or when there are no shots, defensive rebounds or fouls: a box score
 * not filled in yet. No team plays a game without them.
 */
function readCounts(side: CbbdBoxScoreSide): Counts | null {
  const counts = noCounts();
  for (const name of COUNT_NAMES) {
    const value = COUNTS[name](side);
    if (value === null) return null;
    counts[name] = value;
  }
  return counts.fga > 0 && counts.defRebounds > 0 && counts.fouls > 0 ? counts : null;
}

function add(total: Counts, counts: Counts): void {
  for (const name of COUNT_NAMES) total[name] += counts[name];
}

/** One team's side of a counted game. */
interface Side {
  teamId: number;
  points: number;
}

/** Names the contradiction in a team's rows of a game, or null. A missing row isn't one: it is late. */
function contradictionIn(rows: CbbdTeamBoxScore[], opponent: Side): string | null {
  if (rows.length > 1) return "more than one box score";
  if (rows.length === 1 && rows[0].opponentId !== opponent.teamId) {
    return `box score is against team ${rows[0].opponentId}, not ${opponent.teamId}`;
  }
  return null;
}

interface TeamGame {
  late?: undefined;
  teamId: number;
  team: Counts;
  opponent: Counts;
  possessions: number | null;
}

/** A team's counts in one game, or why its box score can't be used yet. */
function readRow(row: CbbdTeamBoxScore | undefined, side: Side, other: Side): TeamGame | { late: string } {
  if (!row) return { late: "no box score yet" };
  const team = readCounts(row.teamStats);
  const opponent = readCounts(row.opponentStats);
  // One team can go without a turnover (it happened in 2026), but not both.
  if (!team || !opponent || team.turnovers + opponent.turnovers === 0) return { late: "incomplete box score" };
  const gap = Math.max(Math.abs(points(team) - side.points), Math.abs(points(opponent) - other.points));
  if (gap > MAX_POINTS_GAP) {
    return {
      late:
        `box score has ${points(team)}-${points(opponent)} points, ` +
        `the final score is ${side.points}-${other.points}`,
    };
  }
  return { teamId: side.teamId, team, opponent, possessions: row.teamStats.possessions };
}

/**
 * The 12 box-score stats of every team in `games`, by CBBD team id. Rows of other games are
 * ignored. A game counts for both teams or, while either box score is late, for neither. Rebounds
 * include team rebounds, and possessions are CBBD's own number, averaged over the games that have
 * it (owner, 2026-12-28).
 */
export function boxScoreStats(
  games: CountedGame[],
  boxScores: CbbdTeamBoxScore[],
): {
  stats: Map<number, BoxScoreStats>;
  gamesCounted: Map<number, number>;
  rowsWithoutPossessions: number;
  leftOut: LeftOutGame[];
  problems: string[];
} {
  const rowsByGame = new Map<number, CbbdTeamBoxScore[]>();
  for (const row of boxScores) {
    const rows = rowsByGame.get(row.gameId);
    if (rows) rows.push(row);
    else rowsByGame.set(row.gameId, [row]);
  }

  const totals = new Map<number, TeamTotals>();
  const leftOut: LeftOutGame[] = [];
  const problems: string[] = [];
  let rowsWithoutPossessions = 0;

  function addTeamGame({ teamId, team, opponent, possessions }: TeamGame): void {
    let total = totals.get(teamId);
    if (!total) {
      total = { games: 0, possessions: 0, gamesWithPossessions: 0, team: noCounts(), opponent: noCounts() };
      totals.set(teamId, total);
    }
    total.games++;
    add(total.team, team);
    add(total.opponent, opponent);
    // No game has 0 possessions, so 0 means missing too.
    if (possessions) {
      total.possessions += possessions;
      total.gamesWithPossessions++;
    } else {
      rowsWithoutPossessions++;
    }
  }

  for (const { id, startDate, homeTeamId, awayTeamId, homePoints, awayPoints } of games) {
    const home = { teamId: homeTeamId, points: homePoints };
    const away = { teamId: awayTeamId, points: awayPoints };
    const sides = [
      { side: home, other: away },
      { side: away, other: home },
    ].map(({ side, other }) => ({
      side,
      other,
      rows: (rowsByGame.get(id) ?? []).filter((row) => row.teamId === side.teamId),
    }));

    const contradictions = sides.flatMap(({ side, other, rows }) => {
      const contradiction = contradictionIn(rows, other);
      return contradiction ? [`game ${id}, team ${side.teamId}: ${contradiction}`] : [];
    });
    if (contradictions.length > 0) {
      problems.push(...contradictions);
      continue;
    }

    // Both rows are read before either is added.
    const [homeRow, awayRow] = sides.map(({ side, other, rows }) => readRow(rows[0], side, other));
    if (homeRow.late !== undefined || awayRow.late !== undefined) {
      const reason = homeRow.late ?? awayRow.late ?? "";
      leftOut.push({ id, startDate, homeTeamId, awayTeamId, reason });
      continue;
    }
    addTeamGame(homeRow);
    addTeamGame(awayRow);
  }

  return {
    stats: new Map([...totals].map(([teamId, total]) => [teamId, statsOf(total)])),
    gamesCounted: new Map([...totals].map(([teamId, total]) => [teamId, total.games])),
    rowsWithoutPossessions,
    leftOut,
    problems,
  };
}
