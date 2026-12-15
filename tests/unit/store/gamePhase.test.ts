import { describe, it, expect } from "vitest";
import {
  GAME_PHASES,
  hasReplayStarted,
  isSeasonPhase,
  isStartPhase,
  isTournamentPhase,
  showsPickBars,
  type GamePhase,
} from "@/store/gamePhase";

const CASES: [string, (phase: GamePhase) => boolean, GamePhase[]][] = [
  ["isStartPhase", isStartPhase, ["start", "startExit"]],
  ["isSeasonPhase", isSeasonPhase, ["seasonEnter", "regularSeason", "selectionSunday"]],
  ["isTournamentPhase", isTournamentPhase, ["picks", "playin", "rounds", "recap"]],
  ["hasReplayStarted", hasReplayStarted, ["rounds", "recap"]],
  ["showsPickBars", showsPickBars, ["playin", "rounds", "recap"]],
];

describe("game phase helpers", () => {
  it.each(CASES)("%s is true in exactly its phases", (_name, check, expected) => {
    expect(GAME_PHASES.filter(check)).toEqual(expected);
  });

  it("exactly one screen shows in every phase", () => {
    for (const phase of GAME_PHASES)
      expect(
        [isStartPhase, isSeasonPhase, isTournamentPhase].filter((check) => check(phase))
      ).toHaveLength(1);
  });
});
