import type { Json } from "@/types/database";
import type { StoredChecks, TeamStatColumns } from "./StoredChecks";

/** A row of `team_stat_snapshots`, with its season. */
export interface SnapshotInfo {
  id: string;
  yearId: string;
  year: number;
  source: "teamrankings" | "cbbd";
  /** The last US day whose games count. */
  asOf: string;
  status: "draft" | "published";
  isFinal: boolean;
  /** Read with `readStoredChecks`: only CBBD snapshots hold our details. */
  checks: Json;
  createdAt: string;
  publishedAt: string | null;
}

/** Argument of `ingest_team_stat_snapshot` (rules in .claude/rules/database.md). */
export type SnapshotPayload = {
  year: number;
  source: "cbbd";
  as_of: string;
  checks: StoredChecks;
  teams: ({ team_id: string } & TeamStatColumns)[];
};
