import type { ScoredRound } from "@/types";

/** Where the player is in the game, in the order a game goes through them. */
export const GAME_PHASES = [
  "start",
  // The start screen fading out while the ball bounces.
  "startExit",
  // The season mounted but still hidden, with no games playing yet.
  "seasonEnter",
  "regularSeason",
  "selectionSunday",
  "picks",
  "playin",
  "rounds",
  "recap",
] as const;

export type GamePhase = (typeof GAME_PHASES)[number];

/** The phase, plus the round being replayed: set in `rounds`, null everywhere else. */
export type PhaseState =
  | { phase: "rounds"; currentRound: ScoredRound }
  | { phase: Exclude<GamePhase, "rounds">; currentRound: null };

/** The start screen is on screen. */
export function isStartPhase(phase: GamePhase): boolean {
  return phase === "start" || phase === "startExit";
}

/** The regular season page is on screen. */
export function isSeasonPhase(phase: GamePhase): boolean {
  return phase === "seasonEnter" || phase === "regularSeason" || phase === "selectionSunday";
}

/** The bracket is on screen. */
export function isTournamentPhase(phase: GamePhase): boolean {
  return phase === "picks" || showsPickBars(phase);
}

/** The bracket rounds are being replayed or are over: scores and the score panel show. */
export function hasReplayStarted(phase: GamePhase): boolean {
  return phase === "rounds" || phase === "recap";
}

/** The player's picks show as bars next to the results (play-in games on). */
export function showsPickBars(phase: GamePhase): boolean {
  return phase === "playin" || hasReplayStarted(phase);
}
