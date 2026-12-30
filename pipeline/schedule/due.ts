import type { SnapshotInfo } from "@/models/teamRegistry";
import { endOfDay, lastFinishedDay } from "@/pipeline/cli/seasonDay";
import { liveSnapshot } from "@/pipeline/load";

const DAY_MS = 24 * 60 * 60 * 1000;
const SUNDAY = 0;
const THURSDAY = 4;

/** The stats a season should have by now: those of `day`, as its final snapshot or a weekly one. */
export interface Due {
  season: number;
  /** A US day, YYYY-MM-DD. */
  day: string;
  final: boolean;
}

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);

function addDays(day: string, days: number): string {
  return new Date(utc(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** The last `weekday` on or before `day`. */
function onOrBefore(day: string, weekday: number): string {
  return addDays(day, -((utc(day).getUTCDay() - weekday + 7) % 7));
}

/** The Sunday before the third Thursday of March, when the first round starts. */
export function selectionSunday(season: number): string {
  const thirdThursday = onOrBefore(`${season}-03-21`, THURSDAY);
  return onOrBefore(thirdThursday, SUNDAY);
}

/** The latest day whose stats should be out: December 31, then every Sunday, then Selection Sunday for good. */
export function latestDueDay(now: Date): Due {
  const finished = lastFinishedDay(now);
  const season = utc(addDays(finished, 1)).getUTCFullYear();
  const last = selectionSunday(season);
  if (finished >= last) return { season, day: last, final: true };
  const newYearsEve = `${season - 1}-12-31`;
  const sunday = onOrBefore(finished, SUNDAY);
  return { season, day: sunday > newYearsEve ? sunday : newYearsEve, final: false };
}

/** What is still to be published, or null. `snapshots` are those of `latestDueDay(now).season`. */
export function whatIsDue(now: Date, snapshots: SnapshotInfo[]): Due | null {
  const due = latestDueDay(now);
  const done = snapshots.some(
    ({ status, source, asOf, isFinal }) =>
      // A final one is the season's last word, whatever its source or day.
      isFinal || (!due.final && status === "published" && source === "cbbd" && asOf >= due.day),
  );
  if (done) return null;
  // Stats older than the live ones are refused, so after a manual refresh of a later day the final
  // is of that day. It counts the same games: none after Selection Sunday is a regular season one.
  const live = liveSnapshot(snapshots);
  return due.final && live && live.asOf > due.day ? { ...due, day: live.asOf } : due;
}

/** The day ended less than 24 hours ago, so this morning's run is its first try. */
export function isFirstMorning(due: Due, now: Date): boolean {
  return now.getTime() - Date.parse(endOfDay(due.day)) < DAY_MS;
}
