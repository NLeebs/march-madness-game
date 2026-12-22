import type { Tables } from "@/types/database";

/** PostgREST select for `team_season_stats` with each row's team and conference key. */
export const TEAM_SEASON_STATS_SELECT =
  "*, teams(name, team_logo, mascot, primary_color, secondary_color, conferences(key))" as const;

/** One row as `TEAM_SEASON_STATS_SELECT` returns it (pinned in tests/unit/models/databaseTypes.test.ts). */
export type TeamSeasonStatsRow = Tables<"team_season_stats"> & {
  teams:
    | (Pick<Tables<"teams">, "name" | "team_logo" | "mascot" | "primary_color" | "secondary_color"> & {
        conferences: Pick<Tables<"conferences">, "key"> | null;
      })
    | null;
};
