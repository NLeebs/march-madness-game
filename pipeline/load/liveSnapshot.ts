import type { SnapshotInfo } from "@/models/teamRegistry";

/** The one the game uses: the last one published (as TeamStatsRepository picks it), or null. */
export function liveSnapshot(snapshots: SnapshotInfo[]): SnapshotInfo | null {
  const publishedAt = ({ publishedAt: at }: SnapshotInfo) => (at === null ? -Infinity : Date.parse(at));
  return snapshots
    .filter(({ status }) => status === "published")
    .reduce<SnapshotInfo | null>((live, next) => (live && publishedAt(live) >= publishedAt(next) ? live : next), null);
}
