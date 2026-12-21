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

const RANKS = ["rpi_rank", "schedule_strength_rank"] as const;
const PCTS = [
  "three_point_pct",
  "two_point_pct",
  "free_throw_pct",
  "two_point_attempt_pct",
  "offensive_rebound_pct",
  "draw_foul_pct",
  "defensive_rebound_pct",
  "opp_three_point_pct",
  "opp_two_point_pct",
  "cause_turnover_pct",
  "commit_foul_pct",
] as const;

/** True when `value` has at most `decimals` decimals, as Postgres reads its JSON text. */
function fitsDecimals(value: number, decimals: number): boolean {
  return Number(value.toFixed(decimals)) === value;
}

/**
 * The values `ingest_team_stat_snapshot` or the `team_season_stats` checks would reject,
 * one message per value, so a dry run fails where the write would. Mirrors the migration:
 * possessions numeric(4,1) 40-100, ranks whole 1-500, percentages numeric(4,3) strictly
 * between 0 and 1.
 */
export function ingestPayloadProblems(payload: IngestPayload, matched: MatchedTeam[]): string[] {
  const names = new Map(matched.map((m) => [m.team.id, m.name]));
  const problems: string[] = [];
  for (const team of payload.teams) {
    const name = names.get(team.team_id) ?? team.team_id;
    const check = (column: keyof IngestTeam, problem: (value: number) => string | null) => {
      const value = team[column];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        problems.push(`${name}: ${column} ${String(value)} is not a finite number`);
        return;
      }
      const found = problem(value);
      if (found) problems.push(`${name}: ${column} ${value} ${found}`);
    };
    check("possessions", (v) =>
      v < 40 || v > 100 ? "is outside 40 to 100" : fitsDecimals(v, 1) ? null : "has more than 1 decimal",
    );
    for (const column of RANKS) {
      check(column, (v) =>
        !Number.isInteger(v) ? "is not a whole number" : v < 1 || v > 500 ? "is outside 1 to 500" : null,
      );
    }
    for (const column of PCTS) {
      check(column, (v) =>
        v <= 0 || v >= 1
          ? "is not strictly between 0 and 1"
          : fitsDecimals(v, 3)
            ? null
            : "has more than 3 decimals",
      );
    }
  }
  return problems;
}
