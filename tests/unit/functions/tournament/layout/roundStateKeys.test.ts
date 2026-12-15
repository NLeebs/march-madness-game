import { describe, it, expect } from "vitest";
import { SCORED_ROUNDS } from "@/src/functions/tournament/roundConfig";
import type { PhaseState } from "@/store/gamePhase";
import {
  ROUND_STATE_KEYS,
  showsResults,
  type DisplayRound,
} from "@/src/functions/tournament/layout/roundStateKeys";

describe("ROUND_STATE_KEYS", () => {
  it("maps each displayed round to its matchups and picks state", () => {
    expect(ROUND_STATE_KEYS).toEqual({
      playin: { matchupsKey: "roundOneMatchups", picksKey: "roundTwoPicks" },
      1: { matchupsKey: "roundOneMatchups", picksKey: "roundTwoPicks" },
      2: { matchupsKey: "roundTwoMatchups", picksKey: "roundTwoPicks" },
      "sweet sixteen": { matchupsKey: "roundSweetSixteenMatchups", picksKey: "roundSweetSixteenPicks" },
      "elite eight": { matchupsKey: "roundEliteEightMatchups", picksKey: "roundEliteEightPicks" },
      "final four": { matchupsKey: "roundFinalFourMatchups", picksKey: "roundFinalFourPicks" },
      finals: { matchupsKey: "roundFinalsMatchups", picksKey: "roundFinalsPicks" },
      champion: { matchupsKey: "champion", picksKey: "champion" },
    });
  });
});

const PICKS: PhaseState = { phase: "picks", currentRound: null };
const PLAYIN: PhaseState = { phase: "playin", currentRound: null };
const RECAP: PhaseState = { phase: "recap", currentRound: null };
const LATER_ROUNDS = SCORED_ROUNDS.slice(1);

describe("showsResults", () => {
  it.each<DisplayRound>(["playin", 1])("%s always shows results", (round) => {
    expect(showsResults(round, PICKS)).toBe(true);
  });

  it.each(LATER_ROUNDS)("%s shows picks before the rounds start", (round) => {
    expect(showsResults(round, PICKS)).toBe(false);
    expect(showsResults(round, PLAYIN)).toBe(false);
  });

  it.each(LATER_ROUNDS)("%s shows results once its games have started", (round) => {
    const showing = SCORED_ROUNDS.filter((currentRound) =>
      showsResults(round, { phase: "rounds", currentRound })
    );
    expect(showing).toEqual(SCORED_ROUNDS.slice(SCORED_ROUNDS.indexOf(round)));
  });

  it("champion shows results only in the recap", () => {
    expect(showsResults("champion", { phase: "rounds", currentRound: "finals" })).toBe(false);
    expect(showsResults("champion", RECAP)).toBe(true);
  });

  it.each<DisplayRound>(["playin", ...SCORED_ROUNDS, "champion"])("%s shows results in the recap", (round) => {
    expect(showsResults(round, RECAP)).toBe(true);
  });
});
