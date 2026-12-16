import { describe, it, expect } from "vitest";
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
});
