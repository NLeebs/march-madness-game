import { describe, it, expect } from "vitest";
import {
  requireChampion,
  requirePlayinMatchups,
} from "@/src/functions/tournament/requireBracketData";
import { emptyBracket } from "@/src/functions/tournament/emptyState";
import { GameDataError } from "@/src/functions/generic";

describe("requirePlayinMatchups", () => {
  it("returns round one's play-in games", () => {
    const roundOne = emptyBracket().roundOneMatchups;
    expect(requirePlayinMatchups(roundOne)).toBe(roundOne.playin);
  });

  it("throws GameDataError when round one has no play-in games", () => {
    expect(() => requirePlayinMatchups({})).toThrow(GameDataError);
    expect(() => requirePlayinMatchups({})).toThrow(
      "requirePlayinMatchups: round one has no play-in games"
    );
  });
});

describe("requireChampion", () => {
  it("returns the champion slot", () => {
    const champ = { team: "Duke", seed: "1" };
    expect(requireChampion({ champion: [[champ]] })).toBe(champ);
  });

  it("throws GameDataError when there is no champion region", () => {
    expect(() => requireChampion({})).toThrow(GameDataError);
    expect(() => requireChampion({})).toThrow("requireChampion: no champion yet");
  });

  it("throws GameDataError when the champion slot is empty", () => {
    expect(() => requireChampion({ champion: [[]] })).toThrow(
      "requireChampion: no champion yet"
    );
  });
});
