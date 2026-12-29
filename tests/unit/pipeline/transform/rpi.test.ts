import { describe, expect, it } from "vitest";
import { computeRatings, rankByValue, selectGames, type CountedGame } from "@/pipeline/transform";
import { expected2026, games2026, SELECTION_SUNDAY_2026 } from "@/tests/fixtures/cbbd/season2026";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

const [A, B, C, D] = [1, 2, 3, 4];
let nextId = 1;

/** `home` hosts `away`; the winner is one of the two. */
function game(home: number, away: number, winner: number, neutralSite = false): CountedGame {
  const homeWins = winner === home;
  return {
    id: nextId++,
    startDate: "2025-12-01T00:00:00.000Z",
    neutralSite,
    homeTeamId: home,
    awayTeamId: away,
    homePoints: homeWins ? 80 : 70,
    awayPoints: homeWins ? 70 : 80,
  };
}

const EXAMPLE = [game(A, B, A), game(C, A, A), game(B, C, B, true), game(A, B, B)];

function ratingOf(games: CountedGame[], teamId: number) {
  const rating = computeRatings(games).get(teamId);
  if (!rating) throw new Error(`no rating for team ${teamId}`);
  return rating;
}

describe("computeRatings", () => {
  it.each([
    // RPI = WP / 4 + OWP / 2 + OOWP / 4; schedule strength = (2 x OWP + OOWP) / 3
    ["A", A, 2.0 / 3.4 / 4 + 2 / 3 / 2 + 11 / 18 / 4, 35 / 54],
    ["B", B, 2.4 / 3.0 / 4 + 2 / 3 / 2 + 11 / 18 / 4, 35 / 54],
    ["C", C, 0 / 4 + 1 / 2 / 2 + 2 / 3 / 4, 5 / 9],
  ])("computes the worked example for %s", (_, teamId, rpi, scheduleStrength) => {
    const rating = ratingOf(EXAMPLE, teamId);

    expect(rating.rpi).toBeCloseTo(rpi, 12);
    expect(rating.scheduleStrength).toBeCloseTo(scheduleStrength, 12);
  });

  it("doesn't care who is listed at home at a neutral site", () => {
    const listed = [game(A, B, A, true), game(A, C, C)];
    const swapped = [game(B, A, A, true), game(A, C, C)];

    expect(computeRatings(swapped)).toEqual(computeRatings(listed));
  });

  it("ignores the order of games", () => {
    const reversed = computeRatings([...EXAMPLE].reverse());

    for (const [teamId, rating] of computeRatings(EXAMPLE)) {
      expect(reversed.get(teamId)?.rpi).toBeCloseTo(rating.rpi, 12);
      expect(reversed.get(teamId)?.scheduleStrength).toBeCloseTo(rating.scheduleStrength, 12);
    }
  });

  it("leaves out an opponent with no other games", () => {
    // A's opponents: B (beat C elsewhere: 1.0) and D (played only A).
    // OWP(A) = 1; OWP(B) = mean(A without B = 1, C without B: none) = 1; OWP(D) = A without D = 0.
    // OOWP(A) = mean(OWP(B), OWP(D)) = 0.5
    const games = [game(A, B, B, true), game(B, C, B, true), game(A, D, A, true)];

    expect(ratingOf(games, A).scheduleStrength).toBeCloseTo((2 * 1 + 0.5) / 3, 12);
  });

  it("gives NaN only to a team whose opponents played nobody else", () => {
    // Teams 4 and 5 played only each other.
    const ratings = computeRatings([...EXAMPLE, game(D, 5, D)]);

    const unrated = [...ratings].filter(([, { rpi, scheduleStrength }]) => isNaN(rpi) && isNaN(scheduleStrength));
    expect(unrated.map(([teamId]) => teamId)).toEqual([D, 5]);
    expect(ratings.get(A)).toEqual(computeRatings(EXAMPLE).get(A));
  });
});

describe("rankByValue", () => {
  it("ranks the highest first, and equal values share the better rank", () => {
    const values = new Map([
      [A, 1],
      [B, 2],
      [C, 2 + 1e-14],
      [D, 3],
    ]);

    expect(rankByValue(values)).toEqual(
      new Map([
        [D, 1],
        [B, 2],
        [C, 2],
        [A, 4],
      ]),
    );
  });
});

describe("the 2026 season", () => {
  it("matches the separately calculated ranks of all 365 teams", () => {
    const teamIds = teams2026.map((team) => team.id);
    const { games } = selectGames(games2026, new Set(teamIds), SELECTION_SUNDAY_2026);
    const ratings = computeRatings(games);
    const rpi = rankByValue(new Map([...ratings].map(([id, rating]) => [id, rating.rpi])));
    const schedule = rankByValue(new Map([...ratings].map(([id, rating]) => [id, rating.scheduleStrength])));

    const ranks = Object.fromEntries(
      teamIds.map((id) => [id, { rpi_rank: rpi.get(id), schedule_strength_rank: schedule.get(id) }]),
    );
    expect(Object.keys(ranks)).toHaveLength(365);
    expect(ranks).toEqual(expected2026.ranks);
  });
});
