// Every limit of the snapshot checks, with the measurement behind it. "2026" is CBBD's 2026 season
// replayed week by week, January 1 to March 16 (tests/fixtures/cbbd/weekly-2026.json): a normal
// week must never be held. A value equal to its limit passes.
import type { StatName } from "@/models/teamRegistry";

export type RankName = "rpi_rank" | "schedule_strength_rank";
/** The stats whose league average means something: a rank's average never changes. */
export type AveragedStat = Exclude<StatName, RankName>;

export const LIMITS = {
  /** Share of the games that should count. 2026 had none missing after the season. */
  missingGames: 0.01,
  /** Per team. The 2026 minimum on January 1 was 8. */
  minGamesPerTeam: 5,
  /** Move of a league average since the last snapshot. 2026's largest: 0.0023 and 0.18. */
  drift: { percentage: 0.01, possessions: 0.5 },
  /** Distance of a season's first snapshot from `BASELINE_2026`. */
  firstSnapshot: { percentage: 0.03, possessions: 3 },
} as const;

/** The database's own ranges (team_season_stats). Percentages are exclusive. */
export const RANGES = {
  possessions: { min: 40, max: 100 },
  rank: { min: 1, max: 500 },
} as const;

/** CBBD's 2026 league averages through the night of January 1: 2,208 games, 365 teams. */
export const BASELINE_2026: Record<AveragedStat, number> = {
  possessions: 69.6274,
  three_point_pct: 0.3341,
  two_point_pct: 0.5167,
  free_throw_pct: 0.7152,
  two_point_attempt_pct: 0.603,
  offensive_rebound_pct: 0.3092,
  draw_foul_pct: 0.2225,
  defensive_rebound_pct: 0.6882,
  opp_three_point_pct: 0.3362,
  opp_two_point_pct: 0.5195,
  cause_turnover_pct: 0.1511,
  commit_foul_pct: 0.2234,
};

export const RANK_NAMES: RankName[] = ["rpi_rank", "schedule_strength_rank"];
// cast: Object.keys loses the key type of a complete Record
export const AVERAGED_STATS = Object.keys(BASELINE_2026) as AveragedStat[];
export const STAT_NAMES: StatName[] = [...AVERAGED_STATS, ...RANK_NAMES];
