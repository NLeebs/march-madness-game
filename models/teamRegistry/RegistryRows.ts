import type { Database } from "@/types/database";

type PublicTables = Database["public"]["Tables"];
type ProgramRow = PublicTables["programs"]["Row"];
type ConferenceRow = PublicTables["conferences"]["Row"];
type TeamRow = PublicTables["teams"]["Row"];

/** A school with a team, under the name it plays with. */
export interface School {
  slug: string;
  name: string;
}

/** What a new season's `tournament_scoring_rules` row says. */
export interface ScoringRules {
  description: string;
  version: string;
}

// The columns the team registry reads (team-stats pipeline, `npm run stats:sync-teams`).
export type RegistryProgram = Pick<ProgramRow, "id" | "slug" | "name" | "cbbd_team_id">;
export type RegistryConference = Pick<ConferenceRow, "id" | "key" | "conference" | "cbbd_conference_id">;
export type RegistryTeam = Pick<
  TeamRow,
  | "id"
  | "program_id"
  | "name"
  | "mascot"
  | "primary_color"
  | "secondary_color"
  | "conference_id"
  | "team_logo"
>;
