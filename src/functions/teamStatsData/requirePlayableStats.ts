import type {
  TeamDefensiveStats,
  TeamOffensiveStats,
  TeamStats,
} from "@/models";
import { GameDataError } from "@/src/functions/generic/GameDataError";

// Stored as numeric strings; `playGame` converts them.
const NUMERIC_STATS = ["possessions", "rpi", "schedule-strength"] as const;

const OFFENSIVE_PERCENTAGES: readonly (keyof TeamOffensiveStats)[] = [
  "draw-foul-percentage",
  "free-throw-percentage",
  "offensive-rebound-percentage",
  "three-point-percentage",
  "two-point-attempt-percentage",
  "two-point-percentage",
];

const DEFENSIVE_PERCENTAGES: readonly (keyof TeamDefensiveStats)[] = [
  "cause-turnover-percentage",
  "commit-foul-percentage",
  "defensive-rebound-percentage",
  "opp-three-point-percentage",
  "opp-two-point-percentage",
];

// `Number("")` and `Number(null)` are 0, so a missing value must not be converted.
const isNumeric = (value: unknown): boolean =>
  typeof value === "string"
    ? value.trim() !== "" && Number.isFinite(Number(value))
    : Number.isFinite(value);

/**
 * Throws `GameDataError` for the first stat `playGame` can't use: a missing,
 * empty or non-finite value. The stats come from Firebase unchecked, so the
 * types don't guarantee them. A real 0 is allowed.
 */
export function requirePlayableStats(team: TeamStats): void {
  const requireStat = (stat: string, value: unknown, isValid: boolean) => {
    if (!isValid) {
      // The facts are in the message too: the API answers with only the message,
      // so that is all the browser's crash report gets.
      throw new GameDataError(
        `playGame: ${team.name} has a bad ${stat}: ${String(value)}`,
        { team: team.name, stat, value }
      );
    }
  };

  NUMERIC_STATS.forEach((stat) =>
    requireStat(stat, team[stat], isNumeric(team[stat]))
  );

  const offense: Partial<TeamOffensiveStats> | undefined =
    team["stats-offensive"];
  OFFENSIVE_PERCENTAGES.forEach((stat) =>
    requireStat(stat, offense?.[stat], Number.isFinite(offense?.[stat]))
  );

  const defense: Partial<TeamDefensiveStats> | undefined =
    team["stats-defense"];
  DEFENSIVE_PERCENTAGES.forEach((stat) =>
    requireStat(stat, defense?.[stat], Number.isFinite(defense?.[stat]))
  );
}
