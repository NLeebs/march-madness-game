export type { RegistryConference, RegistryProgram, RegistryTeam } from "@/models/teamRegistry";

/** `pipeline/config/cbbd-links.json`: how our conferences and programs map to CBBD. */
export interface LinkFile {
  /** Our conference key -> CBBD conference id. */
  conferences: Record<string, number>;
  /** Our program slug -> CBBD `school`, for the names that differ. */
  programs: Record<string, string>;
}
