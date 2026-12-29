export type { RegistryConference, RegistryProgram, RegistryTeam } from "@/models/teamRegistry";

/** `pipeline/config/cbbd-links.json`: how our conferences and programs map to CBBD. */
export interface LinkFile {
  /** Our conference key -> CBBD conference id. */
  conferences: Record<string, number>;
  /** Our program slug -> CBBD `school`, for the names that differ. */
  programs: Record<string, string>;
}

/**
 * `pipeline/config/colour-overrides.json`: our program slug -> the school's own brand colours,
 * where CBBD's lose the colour the school is known for. They replace CBBD's in an open season.
 */
export type ColourOverrides = Record<string, { primary: string; secondary: string }>;

/** `pipeline/config/logos.json`: program slug -> logo path, for a program with no stored logo. */
export type LogoFile = Record<string, string>;
