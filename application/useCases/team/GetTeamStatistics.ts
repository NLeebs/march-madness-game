import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { loadSnapshotStats } from "@/application/useCases/team/loadSnapshotStats";
import { ValidationError } from "@/utils/errorHandling";
import { noServerTiming, type ServerTiming } from "@/utils/api/serverTiming";
import type { ConferenceMap } from "@/models";

/**
 * The stats of a year's published snapshot: the given one (from a field token), else
 * the year's latest. An unknown year, a year without a published snapshot, or a
 * snapshot of another year is a ValidationError.
 */
export async function getTeamStatistics(
  { yearId, snapshotId }: { yearId: string; snapshotId?: string },
  timing: ServerTiming = noServerTiming
): Promise<{ snapshotId: string; stats: ConferenceMap }> {
  const id =
    snapshotId ??
    (await timing.time("snapshot", () =>
      new TeamStatsRepository().getLatestPublishedSnapshotId(yearId)
    ));
  if (id === null) {
    throw new ValidationError("No published team stats for year " + yearId);
  }
  const loaded = await timing.time("stats", () => loadSnapshotStats(id));
  if (loaded.yearId !== yearId) {
    throw new ValidationError("Team stats snapshot does not belong to year " + yearId);
  }
  return { snapshotId: id, stats: loaded.stats };
}
