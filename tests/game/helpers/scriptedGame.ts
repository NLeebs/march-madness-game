import { playGame } from "@/src/functions";
import type {
  TeamDefensiveStats,
  TeamOffensiveStats,
  TeamStats,
} from "@/models";
import {
  buildDefensiveStats,
  buildOffensiveStats,
  buildTeamStats,
} from "@/tests/factories";

/** More draws than any scripted game needs, so a game that never ends fails instead of hanging. */
const MAX_DRAWS = 5000;

/** A team with the same strength of schedule as every other, so neither side gets a bias. */
export function buildSide(
  name: string,
  rpi: string,
  possessions: string,
  offense: Partial<TeamOffensiveStats>,
  defense: Partial<TeamDefensiveStats>
): TeamStats {
  return buildTeamStats({
    name,
    rpi,
    possessions,
    "schedule-strength": "1",
    "stats-offensive": buildOffensiveStats(offense),
    "stats-defense": buildDefensiveStats(defense),
  });
}

/** Plays one game and counts its random draws; throws after `MAX_DRAWS`. */
export function playCounted(
  favored: TeamStats,
  underdog: TeamStats,
  rng: () => number
): { result: ReturnType<typeof playGame>; draws: number } {
  let draws = 0;
  const result = playGame(favored, underdog, () => {
    draws++;
    if (draws > MAX_DRAWS) {
      throw new Error(`playCounted: the game drew more than ${MAX_DRAWS} numbers`);
    }
    return rng();
  });
  return { result, draws };
}
