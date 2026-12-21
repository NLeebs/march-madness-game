import type { TeamSeasonStatsRow } from "@/application/mappers/mapTeamSeasonStatsToConferenceMap";
import type { MatchedTeam } from "./matchTeams";
import type { IngestPayload } from "./snapshotPayload";
import type { TeamUpsertRow } from "./teamDetails";

/**
 * The rows Supabase would return for `payload` after `details` are written, built in memory
 * so a dry run can check parity through the shared mapper. `snapshot_id` is a placeholder.
 */
export function toTeamSeasonStatsRows(
  payload: IngestPayload,
  matched: MatchedTeam[],
  details: TeamUpsertRow[],
): TeamSeasonStatsRow[] {
  const byId = new Map(matched.map((m) => [m.team.id, m]));
  const detailsById = new Map(details.map((d) => [d.id, d]));
  return payload.teams.map((stats) => {
    const m = byId.get(stats.team_id);
    if (!m) throw new Error(`payload team ${stats.team_id} was not matched to a Supabase team`);
    const team = detailsById.get(stats.team_id) ?? m.team;
    return {
      ...stats,
      snapshot_id: "dry-run",
      teams: {
        name: team.name,
        team_logo: team.team_logo,
        mascot: team.mascot,
        primary_color: team.primary_color,
        secondary_color: team.secondary_color,
        conferences: { key: m.conferenceKey },
      },
    };
  });
}
