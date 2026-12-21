import type { MatchedTeam } from "./matchTeams";

/** `as_of` of each backfilled season: the stats Firebase holds were taken on Selection Sunday. */
export const SELECTION_SUNDAY: Readonly<Record<number, string>> = {
  2023: "2023-03-12",
  2024: "2024-03-17",
  2025: "2025-03-16",
  2026: "2026-03-15",
};

// Type aliases (not interfaces) so the payload is assignable to the generated `Json` type.
export type IngestTeam = {
  team_id: string;
  possessions: number;
  rpi_rank: number;
  schedule_strength_rank: number;
  three_point_pct: number;
  two_point_pct: number;
  free_throw_pct: number;
  two_point_attempt_pct: number;
  offensive_rebound_pct: number;
  draw_foul_pct: number;
  defensive_rebound_pct: number;
  opp_three_point_pct: number;
  opp_two_point_pct: number;
  cause_turnover_pct: number;
  commit_foul_pct: number;
};

export type IngestPayload = {
  year: number;
  source: "teamrankings";
  as_of: string;
  checks: { backfill: "firebase" };
  teams: IngestTeam[];
};

/** The `ingest_team_stat_snapshot` payload for one year of Firebase stats. */
export function buildIngestPayload(year: number, matched: MatchedTeam[]): IngestPayload {
  const asOf = SELECTION_SUNDAY[year];
  if (!asOf) throw new Error(`${year}: no Selection Sunday date; add it to SELECTION_SUNDAY`);
  return {
    year,
    source: "teamrankings",
    as_of: asOf,
    checks: { backfill: "firebase" },
    teams: matched.map(({ team, stats }) => {
      const off = stats["stats-offensive"];
      const def = stats["stats-defense"];
      return {
        team_id: team.id,
        possessions: Number(stats.possessions),
        rpi_rank: Number(stats.rpi),
        schedule_strength_rank: Number(stats["schedule-strength"]),
        three_point_pct: off["three-point-percentage"],
        two_point_pct: off["two-point-percentage"],
        free_throw_pct: off["free-throw-percentage"],
        two_point_attempt_pct: off["two-point-attempt-percentage"],
        offensive_rebound_pct: off["offensive-rebound-percentage"],
        draw_foul_pct: off["draw-foul-percentage"],
        defensive_rebound_pct: def["defensive-rebound-percentage"],
        opp_three_point_pct: def["opp-three-point-percentage"],
        opp_two_point_pct: def["opp-two-point-percentage"],
        cause_turnover_pct: def["cause-turnover-percentage"],
        commit_foul_pct: def["commit-foul-percentage"],
      };
    }),
  };
}
