import type { ParityResult } from "./parity";

export type YearStep = "ingest-and-publish" | "parity-only";

/** A year that already has a final snapshot is only checked, never ingested again. */
export function planYear(hasFinalSnapshot: boolean): YearStep {
  return hasFinalSnapshot ? "parity-only" : "ingest-and-publish";
}

/** A draft is published only when it equals Firebase and the run is writing. */
export function shouldPublish(parity: ParityResult, write: boolean): boolean {
  return write && parity.equal;
}

/** 0 only when at least one year ran and every year ended ok. */
export function exitCode(results: { year: number; ok: boolean }[]): 0 | 1 {
  return results.length > 0 && results.every((r) => r.ok) ? 0 : 1;
}

export interface YearWrites {
  linkPrograms: boolean;
  updateTeams: boolean;
  ingest: boolean;
}

/**
 * What a year's run may write. A final year writes nothing at all, so a re-run never
 * reverts `teams` edits made after the backfill (they show up as parity differences instead).
 */
export function planWrites(year: {
  hasFinalSnapshot: boolean;
  write: boolean;
  unlinked: number;
  changedTeams: number;
}): YearWrites {
  const writing = year.write && !year.hasFinalSnapshot;
  return {
    linkPrograms: writing && year.unlinked > 0,
    updateTeams: writing && year.changedTeams > 0,
    ingest: writing,
  };
}
