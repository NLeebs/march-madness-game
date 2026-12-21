import type { Tables } from "@/types/database";
import { expandHexColour } from "./colours";
import type { MatchedTeam } from "./matchTeams";

/** Every not-null column of `teams` plus the details, so an upsert on `id` changes only the details. */
export type TeamUpsertRow = Pick<
  Tables<"teams">,
  | "id"
  | "name"
  | "year_id"
  | "conference_id"
  | "team_logo"
  | "program_id"
  | "mascot"
  | "primary_color"
  | "secondary_color"
>;

/** The rows whose mascot or (expanded) colours differ from Firebase, with the Firebase values. */
export function diffTeamDetails(matched: MatchedTeam[]): TeamUpsertRow[] {
  const rows: TeamUpsertRow[] = [];
  for (const { team, stats } of matched) {
    const mascot = stats.mascot;
    const primary = expandHexColour(stats["primary-color"]);
    const secondary = expandHexColour(stats["secondary-color"]);
    if (team.mascot === mascot && team.primary_color === primary && team.secondary_color === secondary) {
      continue;
    }
    rows.push({
      id: team.id,
      name: team.name,
      year_id: team.year_id,
      conference_id: team.conference_id,
      team_logo: team.team_logo,
      program_id: team.program_id,
      mascot,
      primary_color: primary,
      secondary_color: secondary,
    });
  }
  return rows;
}
