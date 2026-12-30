import type { PlayableYear } from "@/application/useCases";

/** The year a player starts on: the newest complete one, or the newest when none is. `years` is oldest first. */
export function defaultYearId(years: PlayableYear[] | undefined): string {
  const year = years?.findLast(({ isComplete }) => isComplete) ?? years?.at(-1);
  return year?.id ?? "";
}
