import type { StoredChecks, TeamStatColumns } from "@/models/teamRegistry";
import type { SeasonChanges } from "@/pipeline/registry";

/** One team's stats, close to 2026's league averages. */
export function buildTeamStatColumns(overrides: Partial<TeamStatColumns> = {}): TeamStatColumns {
  return {
    possessions: 69.6,
    rpi_rank: 1,
    schedule_strength_rank: 1,
    three_point_pct: 0.334,
    two_point_pct: 0.517,
    free_throw_pct: 0.715,
    two_point_attempt_pct: 0.603,
    offensive_rebound_pct: 0.309,
    draw_foul_pct: 0.222,
    defensive_rebound_pct: 0.688,
    opp_three_point_pct: 0.336,
    opp_two_point_pct: 0.52,
    cause_turnover_pct: 0.151,
    commit_foul_pct: 0.223,
    ...overrides,
  };
}

/** A team sync that changes nothing. */
export function buildSeasonChanges(overrides: Partial<SeasonChanges> = {}): SeasonChanges {
  return {
    conferenceLinks: 0,
    programLinks: 0,
    newPrograms: [],
    added: [],
    dropped: [],
    notInCbbd: [],
    moved: [],
    renamed: [],
    detailChanges: [],
    differsFromCbbd: [],
    cbbdOnly: [],
    needsAttention: [],
    colourOverrides: [],
    conferenceNames: [],
    ...overrides,
  };
}

/** What a snapshot that passed every check stores. */
export function buildStoredChecks(overrides: Partial<StoredChecks> = {}): StoredChecks {
  return {
    version: 1,
    gamesCounted: 2208,
    gamesNotFinal: 0,
    rowsWithoutPossessions: 0,
    leftOut: [],
    holds: [],
    lines: [{ name: "Missing games", passed: true, detail: "0 of 2208 (0.0%)" }],
    biggestChanges: [],
    ...overrides,
  };
}
