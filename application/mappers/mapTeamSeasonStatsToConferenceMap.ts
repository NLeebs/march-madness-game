import type { Tables } from "@/types/database";
import type { ConferenceMap, TeamStats } from "@/models/teamData";
import { GameDataError } from "@/src/functions/generic/GameDataError";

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

function missing(teamId: string, field: string): GameDataError {
  return new GameDataError(`Team stats row is missing ${field}`, { teamId, field });
}

/**
 * Builds the Firebase-shaped `ConferenceMap` (conference key -> team name -> stats)
 * from Supabase stats rows. PostgREST may send numeric columns as strings, so every
 * number goes through `Number()`. Throws `GameDataError` on missing data; never fills defaults.
 */
export function mapTeamSeasonStatsToConferenceMap(rows: TeamSeasonStatsRow[]): ConferenceMap {
  const map: ConferenceMap = {};
  for (const row of rows) {
    const team = row.teams;
    if (!team) throw missing(row.team_id, "teams");
    const conference = team.conferences?.key;
    if (!conference) throw missing(row.team_id, "conferences.key");
    if (team.team_logo === null) throw missing(row.team_id, "team_logo");
    if (team.mascot === null) throw missing(row.team_id, "mascot");
    if (team.primary_color === null) throw missing(row.team_id, "primary_color");

    const teams = (map[conference] ??= {});
    if (teams[team.name]) {
      throw new GameDataError("Two stats rows for the same team", { conference, team: team.name });
    }
    const stats: TeamStats = {
      name: team.name,
      logo: team.team_logo,
      mascot: team.mascot,
      possessions: Number(row.possessions).toFixed(1),
      rpi: String(Number(row.rpi_rank)),
      "schedule-strength": String(Number(row.schedule_strength_rank)),
      "primary-color": team.primary_color,
      "secondary-color": team.secondary_color,
      "stats-offensive": {
        "three-point-percentage": Number(row.three_point_pct),
        "two-point-percentage": Number(row.two_point_pct),
        "free-throw-percentage": Number(row.free_throw_pct),
        "two-point-attempt-percentage": Number(row.two_point_attempt_pct),
        "offensive-rebound-percentage": Number(row.offensive_rebound_pct),
        "draw-foul-percentage": Number(row.draw_foul_pct),
      },
      "stats-defense": {
        "defensive-rebound-percentage": Number(row.defensive_rebound_pct),
        "opp-three-point-percentage": Number(row.opp_three_point_pct),
        "opp-two-point-percentage": Number(row.opp_two_point_pct),
        "cause-turnover-percentage": Number(row.cause_turnover_pct),
        "commit-foul-percentage": Number(row.commit_foul_pct),
      },
    };
    teams[team.name] = stats;
  }
  return map;
}
