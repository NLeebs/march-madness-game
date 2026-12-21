import { describe, it, expect } from "vitest";
import { buildIngestPayload, SELECTION_SUNDAY } from "@/scripts/stats/lib/snapshotPayload";
import { firebaseTeam, matched } from "./fixtures";

const distinct = firebaseTeam("Duke", {
  possessions: "69.1",
  rpi: "178",
  "schedule-strength": "7",
  "stats-offensive": {
    "three-point-percentage": 0.301,
    "two-point-percentage": 0.302,
    "free-throw-percentage": 0.303,
    "two-point-attempt-percentage": 0.304,
    "offensive-rebound-percentage": 0.305,
    "draw-foul-percentage": 0.306,
  },
  "stats-defense": {
    "defensive-rebound-percentage": 0.307,
    "opp-three-point-percentage": 0.308,
    "opp-two-point-percentage": 0.309,
    "cause-turnover-percentage": 0.31,
    "commit-foul-percentage": 0.311,
  },
});

describe("buildIngestPayload", () => {
  it("has the four Selection Sundays", () => {
    expect(SELECTION_SUNDAY).toEqual({
      2023: "2023-03-12",
      2024: "2024-03-17",
      2025: "2025-03-16",
      2026: "2026-03-15",
    });
  });

  it("builds the snapshot header for the year", () => {
    const payload = buildIngestPayload(2026, [matched("acc", distinct)]);
    expect(payload).toMatchObject({
      year: 2026,
      source: "teamrankings",
      as_of: "2026-03-15",
      checks: { backfill: "firebase" },
    });
  });

  it("maps every stat to its column as a number", () => {
    const payload = buildIngestPayload(2023, [matched("acc", distinct)]);
    expect(payload.teams).toEqual([
      {
        team_id: "id-Duke",
        possessions: 69.1,
        rpi_rank: 178,
        schedule_strength_rank: 7,
        three_point_pct: 0.301,
        two_point_pct: 0.302,
        free_throw_pct: 0.303,
        two_point_attempt_pct: 0.304,
        offensive_rebound_pct: 0.305,
        draw_foul_pct: 0.306,
        defensive_rebound_pct: 0.307,
        opp_three_point_pct: 0.308,
        opp_two_point_pct: 0.309,
        cause_turnover_pct: 0.31,
        commit_foul_pct: 0.311,
      },
    ]);
  });

  it("refuses a year without a Selection Sunday", () => {
    expect(() => buildIngestPayload(2027, [matched("acc", distinct)])).toThrow(/2027/);
  });
});
