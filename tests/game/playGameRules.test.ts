import { describe, it, expect, vi } from "vitest";
import { GameDataError, playGame } from "@/src/functions";
import {
  DOG,
  FAV,
  TO,
  TWO,
  buildSide,
  playCounted,
  playScript,
} from "./helpers/scriptedGame";

describe("playGame rules", () => {
  it("team fouls reset after `halftime` possessions", () => {
    const offense = { "free-throw-percentage": 1, "draw-foul-percentage": 1 };
    // The favorite always turns it over; the underdog is fouled every time.
    const favored = buildSide("Favorite", "1", "2", offense, {
      "commit-foul-percentage": 1,
      "cause-turnover-percentage": 0,
    });
    const underdog = buildSide("Underdog", "2", "2", offense, {
      "commit-foul-percentage": 1,
      "cause-turnover-percentage": 1,
    });

    const { result, draws } = playCounted(favored, underdog, () => 0.4);

    expect([result.favoredScore, result.underdogScore]).toEqual([0, 4]);
    // The underdog's one possession per half replays 6 floor fouls each time.
    expect(draws).toBe(63);
  });

  it.each(["favorite", "underdog"])(
    "throws before drawing when the %s has a bad stat",
    (badSide) => {
      const side = (name: string, rpi: string) =>
        buildSide(
          name,
          rpi,
          "70",
          name === badSide ? { "three-point-percentage": NaN } : {},
          {}
        );
      // Throws, because without the check a NaN three-point % never ends the game.
      const rng = vi.fn((): number => {
        throw new Error("playGame drew a number");
      });

      expect(() =>
        playGame(side("favorite", "1"), side("underdog", "2"), rng)
      ).toThrow(GameDataError);
      expect(rng).not.toHaveBeenCalled();
    }
  );

  // Every possession is a turnover, so the draw count pins the overtime length
  // (and its minimum of 1) and the 10-overtime cap. The last draw is the coin flip.
  it.each([
    { possessions: "1", draws: 24 },
    { possessions: "4", draws: 30 },
    { possessions: "40", draws: 192 },
    { possessions: "70", draws: 332 },
  ])(
    "ends a game nobody can score in ($possessions possessions a half)",
    ({ possessions, draws }) => {
      const defense = { "cause-turnover-percentage": 1 };
      const favored = buildSide("Favorite", "1", possessions, {}, defense);
      const underdog = buildSide("Underdog", "2", possessions, {}, defense);

      const low = playCounted(favored, underdog, () => 0.4);
      expect([low.result.favoredScore, low.result.underdogScore]).toEqual([1, 0]);
      expect(low.draws).toBe(draws);

      const high = playCounted(favored, underdog, () => 0.6);
      expect([high.result.favoredScore, high.result.underdogScore]).toEqual([0, 1]);
      expect(high.draws).toBe(draws);
    }
  );

  it("ends when every percentage is 0", () => {
    const offense = {
      "draw-foul-percentage": 0,
      "free-throw-percentage": 0,
      "offensive-rebound-percentage": 0,
      "three-point-percentage": 0,
      "two-point-attempt-percentage": 0,
      "two-point-percentage": 0,
    };
    const defense = {
      "cause-turnover-percentage": 0,
      "commit-foul-percentage": 0,
      "defensive-rebound-percentage": 0,
      "opp-three-point-percentage": 0,
      "opp-two-point-percentage": 0,
    };

    const { result } = playCounted(
      buildSide("Favorite", "1", "70", offense, defense),
      buildSide("Underdog", "2", "70", offense, defense),
      () => 0.4
    );

    expect([result.favoredScore, result.underdogScore]).toEqual([1, 0]);
  });

  it("fouls carry into overtime", () => {
    const offense = { "free-throw-percentage": 1, "draw-foul-percentage": 1 };
    const defense = {
      "commit-foul-percentage": 1,
      "cause-turnover-percentage": 0,
    };

    const { result, draws } = playCounted(
      buildSide("Favorite", "1", "4", offense, defense),
      buildSide("Underdog", "2", "4", offense, defense),
      () => 0.6
    );

    expect([result.favoredScore, result.underdogScore]).toEqual([8, 10]);
    // With the fouls reset, the overtime would replay 6 floor fouls first.
    expect(draws).toBe(152);
  });

  it("a new tip decides who starts overtime", () => {
    // After 8 turnovers the favorite has the ball again when regulation ends.
    const turnovers = Array.from({ length: 8 }, () => TO);

    const result = playScript("4", FAV, ...turnovers, DOG, TWO);

    expect([result.favoredScore, result.underdogScore]).toEqual([0, 2]);
  });
});
