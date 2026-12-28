import { z } from "zod";

/** A team's values for the season. A null means "unknown" and never replaces a stored value. */
type SyncSeasonTeamsDetails = {
  name: string;
  mascot: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  conference_id: string;
  team_logo: string | null;
};

/** The team's program, by our id or (for one created by the same payload) by CBBD's; never both. */
export type SyncSeasonTeamsTeam = SyncSeasonTeamsDetails &
  ({ program_id: string; cbbd_team_id?: never } | { cbbd_team_id: number; program_id?: never });

/** Argument of the `sync_season_teams` function (rules in .claude/rules/database.md). */
export type SyncSeasonTeamsPayload = {
  year: number;
  conference_links: { conference_id: string; cbbd_conference_id: number }[];
  program_links: { program_id: string; cbbd_team_id: number }[];
  new_programs: { name: string; cbbd_team_id: number }[];
  program_names: { program_id: string; name: string }[];
  teams: SyncSeasonTeamsTeam[];
};

const rowCount = z.number().int().nonnegative();

/** What `sync_season_teams` returns: how many rows each part changed. */
export const syncSeasonTeamsResultSchema = z.object({
  conferences_linked: rowCount,
  programs_linked: rowCount,
  programs_created: rowCount,
  programs_renamed: rowCount,
  teams_inserted: rowCount,
  teams_updated: rowCount,
});

export type SyncSeasonTeamsResult = z.infer<typeof syncSeasonTeamsResultSchema>;
