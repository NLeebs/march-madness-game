import type { PlayinMatchup, TournamentRoundMatchups } from "@/types";
import { GameDataError } from "@/src/functions/generic/GameDataError";

/** Round one's play-in games; throws when they are missing. */
export function requirePlayinMatchups(
  roundOne: TournamentRoundMatchups
): PlayinMatchup {
  if (!roundOne.playin) {
    throw new GameDataError(
      "requirePlayinMatchups: round one has no play-in games",
      {}
    );
  }
  return roundOne.playin;
}

/** The single champion slot (`champion[0][0]`) of a bracket or of the picks; throws when it is empty. */
export function requireChampion<T>(champion: { champion?: T[][] }): T {
  const slot = champion.champion?.[0]?.[0];
  if (slot === undefined) {
    throw new GameDataError("requireChampion: no champion yet", {});
  }
  return slot;
}

/**
 * A region's games in a round (matchups or picks). Callers check the key is
 * present first, so an entry holding nothing is bad data; it crashed before.
 */
export function requireRegionGames<K extends string, T>(
  round: { [key in K]?: T[] },
  region: K,
  details: Record<string, unknown> = {}
): T[] {
  const games = round[region];
  if (!games) {
    throw new GameDataError("requireRegionGames: region has no games", {
      ...details,
      region,
    });
  }
  return games;
}
