import type { PlayableYear } from "@/application/useCases";

// `statsAsOf` is a plain day, parsed as UTC midnight: any other zone could show the day before.
const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "2026", or "2027 (stats as of Jan 3)" while the season is unfinished. */
export function yearLabel({ year, isComplete, statsAsOf }: PlayableYear): string {
  return isComplete ? String(year) : `${year} (stats as of ${DAY.format(new Date(statsAsOf))})`;
}
