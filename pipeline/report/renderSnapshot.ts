import type { SnapshotInfo } from "@/models/teamRegistry";
import { readStoredChecks } from "@/pipeline/checks";
import { liveSnapshot } from "@/pipeline/load";
import { checkSections } from "./renderChecks";
import { bullets, section } from "./renderSyncReport";

const NO_DETAILS = "no details stored";

/** One snapshot, for `stats:report` and before `stats:publish`. */
export function renderSnapshot(snapshot: SnapshotInfo): string {
  const { id, year, asOf, source, status, isFinal, publishedAt } = snapshot;
  const checks = readStoredChecks(snapshot.checks);
  const published = publishedAt ? ` ${publishedAt.slice(0, 10)}` : "";
  return [
    `# Snapshot ${id}`,
    bullets([
      `Season: ${year}`,
      `Day: ${asOf}`,
      `Source: ${source}`,
      `Status: ${status}${published}${isFinal ? ", final" : ""}`,
      checks ? `Games counted: ${checks.gamesCounted}` : `Checks: ${NO_DETAILS}`,
    ]),
    ...(checks ? [section("Held for", checks.holds), ...checkSections(checks)] : []),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A season's snapshots, one line each, in the order given. */
export function renderSnapshotList(season: number, snapshots: SnapshotInfo[]): string {
  const live = liveSnapshot(snapshots);
  const lines = snapshots.map((snapshot) => {
    const checks = readStoredChecks(snapshot.checks);
    const facts = [
      snapshot.status,
      ...(snapshot.isFinal ? ["final"] : []),
      ...(snapshot.id === live?.id ? ["live"] : []),
      checks ? `${checks.gamesCounted} games` : NO_DETAILS,
      ...(checks && checks.holds.length > 0 ? [`held for: ${checks.holds.join("; ")}`] : []),
    ];
    return `${snapshot.asOf} ${snapshot.id}: ${facts.join(", ")}`;
  });
  return `# Stats snapshots of ${season}\n\n${lines.length > 0 ? bullets(lines) : "none"}`;
}
