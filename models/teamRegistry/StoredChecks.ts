import type { TeamSeasonStatsSupabase } from "@/models/appStatsData";

/** The stat columns of `team_season_stats`. */
export type TeamStatColumns = Omit<TeamSeasonStatsSupabase, "snapshot_id" | "team_id">;
export type StatName = keyof TeamStatColumns;

/** One check of a snapshot, as the report shows it. */
export type CheckLine = {
  name: string;
  passed: boolean;
  detail: string;
};

/** How one team's stat differs from the last snapshot. */
export type StatChange = {
  school: string;
  stat: StatName;
  from: number;
  to: number;
};

/**
 * The `checks` column of a snapshot made by `stats:refresh`. Snapshots of 2023-2026 hold other
 * JSON there. It and its parts are types, not interfaces, so they fit the generated `Json`.
 */
export type StoredChecks = {
  version: 1;
  gamesCounted: number;
  gamesNotFinal: number;
  rowsWithoutPossessions: number;
  /** Final games without a complete score or box score. `date` is the US day. */
  leftOut: { game: number; teams: string; date: string; reason: string }[];
  /** Why the draft was held; empty when nothing held it. */
  holds: string[];
  lines: CheckLine[];
  biggestChanges: StatChange[];
};
