import { describe, it, expect, vi } from "vitest";
import { GameDataError, playGame } from "@/src/functions";
import { buildSide, playCounted } from "./helpers/scriptedGame";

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
});
