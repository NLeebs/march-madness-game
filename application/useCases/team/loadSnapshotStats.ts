import { unstable_cache } from "next/cache";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { mapTeamSeasonStatsToConferenceMap } from "@/application/mappers/mapTeamSeasonStatsToConferenceMap";
import { ValidationError } from "@/utils/errorHandling";
import type { ConferenceMap } from "@/models";

export interface SnapshotStats {
  yearId: string;
  stats: ConferenceMap;
}

/**
 * The stats of one published snapshot, cached forever per snapshot id. The snapshot's
 * stats rows are immutable, but the entry also holds the joined `teams`/`conferences`
 * columns and the mapper's output: bump the key version ("v1" -> "v2") whenever the
 * mapper changes, or joined team/conference columns change for a year that already
 * has a published snapshot. The anon client is created inside the cached function so
 * nothing request-scoped (cookies) is read, and a failed or empty load throws there
 * so it is never cached.
 */
export function loadSnapshotStats(snapshotId: string): Promise<SnapshotStats> {
  return unstable_cache(
    async (): Promise<SnapshotStats> => {
      const repository = new TeamStatsRepository(createSupabaseAnonClient());
      const snapshot = await repository.getPublishedSnapshot(snapshotId);
      if (!snapshot) throw new ValidationError("Unknown team stats snapshot");
      const rows = await repository.getSnapshotStatsRows(snapshotId);
      return { yearId: snapshot.yearId, stats: mapTeamSeasonStatsToConferenceMap(rows) };
    },
    ["team-stats-snapshot", "v1", snapshotId],
    { revalidate: false },
  )();
}
