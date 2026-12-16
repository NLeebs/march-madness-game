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

// Scripts for `playScript`: the random numbers each event draws. Both sides
// have the same stats, so an event reads the same whoever has the ball.
export const FAV = [0.4]; // tip to the favorite
export const DOG = [0.6]; // tip to the underdog
export const TO = [0.4];
export const TWO = [0.6, 0.6, 0.6, 0.6];
export const THREE = [0.6, 0.8, 0.6, 0.6];
export const TWO_FREE_THROWS = [0.6, 0.6, 0.2, 0.05, 0.6, 0.6];
export const FLOOR_FOUL = [0.6, 0.6, 0.2, 0.6];
export const MISS_OWN_REBOUND = [0.6, 0.6, 0.6, 0.8, 0.8];

/**
 * Plays two identical sides through the scripted events, in order. Throws if
 * the game needs more numbers than the script has, or leaves any unused.
 */
export function playScript(
  possessions: string,
  ...events: readonly (readonly number[])[]
): ReturnType<typeof playGame> {
  const offense = {
    "two-point-attempt-percentage": 0.7,
    "two-point-percentage": 0.7,
    "three-point-percentage": 0.7,
    "free-throw-percentage": 0.7,
    "draw-foul-percentage": 0.3,
    "offensive-rebound-percentage": 0,
  };
  const defense = {
    "opp-two-point-percentage": 0.7,
    "opp-three-point-percentage": 0.7,
    "defensive-rebound-percentage": 0.7,
    "commit-foul-percentage": 0.3,
    "cause-turnover-percentage": 0.5,
  };
  const script = events.flat();
  let next = 0;
  const { result } = playCounted(
    buildSide("Favorite", "1", possessions, offense, defense),
    buildSide("Underdog", "2", possessions, offense, defense),
    () => {
      if (next >= script.length) {
        throw new Error(`playScript: the script ran out after ${next} numbers`);
      }
      return script[next++];
    }
  );
  if (next !== script.length) {
    throw new Error(`playScript: used ${next} of ${script.length} numbers`);
  }
  return result;
}
