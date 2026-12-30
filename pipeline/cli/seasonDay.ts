const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A US day of games is over at 10:00 UTC the next day (5 a.m. in the East, midnight in Hawaii).
 * Fixed per day, so a re-run asks CBBD for the same `until` and is served from the cache.
 */
const DAY_ENDS_MS = 10 * 60 * 60 * 1000;

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The last start time that counts for the US day `day` (YYYY-MM-DD), inclusive. */
export function endOfDay(day: string): string {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00.000Z`) : NaN;
  // Some engines roll February 30 over to March.
  if (Number.isNaN(start) || dayOf(start) !== day) throw new Error(`"${day}" is not a day like 2027-01-03`);
  return new Date(start + DAY_MS + DAY_ENDS_MS).toISOString();
}

export function isFinished(day: string, now: Date): boolean {
  return now.getTime() >= Date.parse(endOfDay(day));
}

export function lastFinishedDay(now: Date): string {
  return dayOf(now.getTime() - DAY_ENDS_MS - DAY_MS);
}

/** The season to work on: it turns to N on January 1 of N at 10:00 UTC, when December's last games are over. */
export function currentSeason(now: Date): number {
  return new Date(now.getTime() - DAY_ENDS_MS).getUTCFullYear();
}

/** The US day a game belongs to: the day whose `endOfDay` is the first at or after its start. */
export function usDay(startDate: string): string {
  return dayOf(Date.parse(startDate) - DAY_ENDS_MS - 1);
}
