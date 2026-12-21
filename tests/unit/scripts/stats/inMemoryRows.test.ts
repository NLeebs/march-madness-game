import { describe, it, expect } from "vitest";
import { toTeamSeasonStatsRows } from "@/scripts/stats/lib/inMemoryRows";
import { compareConferenceMaps } from "@/scripts/stats/lib/parity";
import { buildIngestPayload } from "@/scripts/stats/lib/snapshotPayload";
import { diffTeamDetails } from "@/scripts/stats/lib/teamDetails";
import { matchTeams } from "@/scripts/stats/lib/matchTeams";
import { mapTeamSeasonStatsToConferenceMap } from "@/application/mappers/mapTeamSeasonStatsToConferenceMap";
import { firebaseYear, supabaseTeam } from "./fixtures";

function plan() {
  const teams = [
    // Duke already has its details (expanded colours); the others have none yet.
    supabaseTeam("Duke", "acc", { mascot: "Duke Mascot", primary_color: "#001A57", secondary_color: "#ffffff" }),
    supabaseTeam("North Carolina", "acc"),
    supabaseTeam("Purdue", "bigTen"),
  ];
  const { matched } = matchTeams(firebaseYear(), teams);
  return { matched, payload: buildIngestPayload(2026, matched), details: diffTeamDetails(matched) };
}

describe("toTeamSeasonStatsRows", () => {
  it("rebuilds the Firebase year through the shared mapper", () => {
    const { matched, payload, details } = plan();
    expect(details.map((d) => d.name)).toEqual(["North Carolina", "Purdue"]);
    const rows = toTeamSeasonStatsRows(payload, matched, details);
    expect(rows).toHaveLength(3);
    const parity = compareConferenceMaps(firebaseYear(), mapTeamSeasonStatsToConferenceMap(rows));
    expect(parity).toEqual({ equal: true, total: 0, differences: [] });
  });

  it("shows a payload that differs from Firebase", () => {
    const { matched, payload, details } = plan();
    payload.teams[0].three_point_pct = 0.5;
    const parity = compareConferenceMaps(
      firebaseYear(),
      mapTeamSeasonStatsToConferenceMap(toTeamSeasonStatsRows(payload, matched, details)),
    );
    expect(parity.equal).toBe(false);
    expect(parity.differences).toEqual(["acc / Duke / stats-offensive.three-point-percentage: 0.341 vs 0.5"]);
  });

  it("throws when a payload team was not matched", () => {
    const { matched, payload, details } = plan();
    payload.teams[0].team_id = "unknown";
    expect(() => toTeamSeasonStatsRows(payload, matched, details)).toThrow(/unknown/);
  });
});
