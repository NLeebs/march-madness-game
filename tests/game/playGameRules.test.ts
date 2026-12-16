import { describe, it, expect, vi } from "vitest";
import { GameDataError, playGame } from "@/src/functions";
import {
  DOG,
  FAV,
  FLOOR_FOUL,
  MISS_OWN_REBOUND,
  THREE,
  TO,
  TWO,
  TWO_FREE_THROWS,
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
      expect(low.result).toMatchObject({ overtimes: 10, buzzerBeater: false });

      const high = playCounted(favored, underdog, () => 0.6);
      expect([high.result.favoredScore, high.result.underdogScore]).toEqual([0, 1]);
      expect(high.draws).toBe(draws);
      expect(high.result).toMatchObject({ overtimes: 10, buzzerBeater: false });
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

  const turnovers = (count: number) => Array.from({ length: count }, () => TO);

  it.each([
    {
      name: "tied, makes the last shot",
      possessions: "1",
      script: [FAV, TO, TWO],
      score: [0, 2],
      flags: { overtimes: 0, buzzerBeater: true },
    },
    {
      name: "behind, makes a three",
      possessions: "1",
      script: [FAV, TWO, THREE],
      score: [2, 3],
      flags: { overtimes: 0, buzzerBeater: true },
    },
    {
      name: "putback",
      possessions: "1",
      script: [FAV, MISS_OWN_REBOUND, TWO],
      score: [2, 0],
      flags: { overtimes: 0, buzzerBeater: true },
    },
    {
      name: "floor foul, then makes it",
      possessions: "1",
      script: [FAV, TO, FLOOR_FOUL, TWO],
      score: [0, 2],
      flags: { overtimes: 0, buzzerBeater: true },
    },
    {
      name: "already ahead",
      possessions: "2",
      script: [DOG, TO, TWO, TO, TWO],
      score: [4, 0],
      flags: { overtimes: 0, buzzerBeater: false },
    },
    {
      name: "makes it but still loses",
      possessions: "1",
      script: [FAV, THREE, TWO],
      score: [3, 2],
      flags: { overtimes: 0, buzzerBeater: false },
    },
    {
      name: "wins on free throws",
      possessions: "1",
      script: [FAV, TO, TWO_FREE_THROWS],
      score: [0, 2],
      flags: { overtimes: 0, buzzerBeater: false },
    },
    {
      name: "tied at the buzzer, wins overtime on its last shot",
      possessions: "1",
      script: [FAV, TWO, TWO, FAV, TWO],
      score: [4, 2],
      flags: { overtimes: 1, buzzerBeater: true },
    },
    {
      name: "wins overtime before the last possession",
      possessions: "6",
      script: [FAV, ...turnovers(12), FAV, TWO, TO],
      score: [2, 0],
      flags: { overtimes: 1, buzzerBeater: false },
    },
    {
      name: "second overtime",
      possessions: "1",
      script: [FAV, TO, TO, FAV, TO, DOG, TWO],
      score: [0, 2],
      flags: { overtimes: 2, buzzerBeater: true },
    },
    {
      name: "ties the last overtime at the buzzer, then wins the coin flip",
      possessions: "6",
      script: [
        FAV,
        ...turnovers(12),
        ...Array.from({ length: 9 }, () => [FAV, TO, TO]).flat(),
        FAV,
        TWO,
        TWO,
        [0.6],
      ],
      score: [2, 3],
      flags: { overtimes: 10, buzzerBeater: false },
    },
  ])("flags: $name", ({ possessions, script, score, flags }) => {
    const result = playScript(possessions, ...script);

    expect([result.favoredScore, result.underdogScore]).toEqual(score);
    expect(result).toMatchObject(flags);
  });
});
