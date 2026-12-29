import { describe, expect, it } from "vitest";
import type { TeamStatColumns } from "@/models/teamRegistry";
import {
  BASELINE_2026,
  checkSnapshot,
  leagueAverages,
  type CheckInput,
  type SnapshotSummary,
} from "@/pipeline/checks";
import type { SeasonChanges } from "@/pipeline/registry";
import type { LeftOutGame } from "@/pipeline/transform";
import { buildSeasonChanges, buildTeamStatColumns } from "@/tests/factories";
import weeks from "@/tests/fixtures/cbbd/weekly-2026.json";

const SCHOOLS = new Map([
  [1, "Alder"],
  [2, "Birch"],
  [3, "Cedar"],
]);

const lateGame = (id: number): LeftOutGame => ({
  id,
  startDate: "2027-01-02T00:00:00.000Z",
  homeTeamId: 1,
  awayTeamId: 2,
  reason: "no box score yet",
});

interface Options {
  /** By CBBD team id; the default is one plain team. */
  stats?: Record<number, Partial<TeamStatColumns>>;
  gamesPerTeam?: Record<number, number>;
  gamesCounted?: number;
  leftOut?: number;
  gamesNotFinal?: number;
  changes?: Partial<SeasonChanges>;
  frozen?: boolean;
  final?: boolean;
  previous?: SnapshotSummary | null;
}

function input(options: Options = {}): CheckInput {
  const { stats = { 1: {} }, gamesPerTeam = {}, gamesCounted = 100, previous = null } = options;
  return {
    built: {
      teams: Object.entries(stats).map(([id, change]) => ({
        cbbdTeamId: Number(id),
        gamesCounted: gamesPerTeam[Number(id)] ?? 10,
        ...buildTeamStatColumns(change),
      })),
      gamesCounted,
      leftOut: Array.from({ length: options.leftOut ?? 0 }, (_, index) => lateGame(index)),
      gamesNotFinal: options.gamesNotFinal ?? 0,
      rowsWithoutPossessions: 0,
    },
    plan: {
      payload: {
        year: 2027,
        conference_links: [],
        program_links: [],
        new_programs: [],
        program_names: [],
        teams: [],
      },
      changes: buildSeasonChanges(options.changes),
    },
    frozen: options.frozen ?? false,
    final: options.final ?? false,
    schools: SCHOOLS,
    previous,
  };
}

const check = (options?: Options) => checkSnapshot(input(options));

function summary(stats: Record<number, Partial<TeamStatColumns>> = { 1: {} }, gamesCounted = 100): SnapshotSummary {
  return {
    gamesCounted,
    stats: new Map(Object.entries(stats).map(([id, change]) => [Number(id), buildTeamStatColumns(change)])),
  };
}

it("passes a complete snapshot, with a line for every check", () => {
  const { stops, holds, lines, missingGames } = check({ previous: summary() });

  expect({ stops, holds, missingGames }).toEqual({ stops: [], holds: [], missingGames: 0 });
  expect(lines.map((line) => line.name)).toEqual([
    "Values in range",
    "Logo, mascot and main colour",
    "Same teams as CBBD",
    "Missing games",
    "Games counted",
    "League averages",
    "Games per team",
  ]);
  expect(lines.every((line) => line.passed)).toBe(true);
});

describe("missing games", () => {
  it.each<[string, Options, boolean]>([
    ["none", { gamesCounted: 100 }, false],
    ["1 of 101", { gamesCounted: 100, leftOut: 1 }, false],
    ["1 of 100, exactly 1%", { gamesCounted: 99, leftOut: 1 }, false],
    ["2 of 100", { gamesCounted: 98, leftOut: 2 }, true],
    ["1 left out and 1 not final of 100", { gamesCounted: 98, leftOut: 1, gamesNotFinal: 1 }, true],
    ["1 not final of 100 in the final run", { gamesCounted: 99, gamesNotFinal: 1, final: true }, true],
    ["none in the final run", { gamesCounted: 99, final: true }, false],
  ])("%s", (_case, options, held) => {
    const { holds, lines, missingGames, stops } = check(options);

    expect(holds).toEqual(held ? [expect.stringMatching(/missing/)] : []);
    expect(lines.find((line) => line.name === "Missing games")?.passed).toBe(!held);
    expect(missingGames).toBe((options.leftOut ?? 0) + (options.gamesNotFinal ?? 0));
    expect(stops).toEqual([]);
  });
});

describe("games counted", () => {
  it.each([
    [101, false],
    [100, false],
    [99, true],
  ])("%i after 100", (gamesCounted, held) => {
    const { holds } = check({ gamesCounted, previous: summary() });

    expect(holds).toEqual(held ? [expect.stringMatching(/99 games.*100/)] : []);
  });

  it("holds when the last snapshot's count is unknown", () => {
    expect(check({ previous: { ...summary(), gamesCounted: null } }).holds).toEqual([
      expect.stringMatching(/how many games/),
    ]);
  });
});

describe("league averages against the last snapshot", () => {
  it.each<[Partial<TeamStatColumns>, Partial<TeamStatColumns>, string | null]>([
    [{ two_point_pct: 0.51 }, { two_point_pct: 0.519 }, null],
    // 0.52 - 0.51 is 0.010000000000000009 in floating point.
    [{ two_point_pct: 0.51 }, { two_point_pct: 0.52 }, null],
    [{ two_point_pct: 0.58 }, { two_point_pct: 0.57 }, null],
    [{ two_point_pct: 0.51 }, { two_point_pct: 0.521 }, "two_point_pct"],
    [{ two_point_pct: 0.51 }, { two_point_pct: 0.499 }, "two_point_pct"],
    [{ possessions: 69.6 }, { possessions: 70.1 }, null],
    [{ possessions: 69.6 }, { possessions: 70.2 }, "possessions"],
    [{ rpi_rank: 1 }, { rpi_rank: 200 }, null],
  ])("%j to %j", (from, to, stat) => {
    const { holds } = check({ stats: { 1: to }, previous: summary({ 1: from }) });

    expect(holds).toEqual(stat ? [expect.stringContaining(stat)] : []);
  });

  it("uses only teams in both snapshots", () => {
    const { holds } = check({
      stats: { 1: {}, 2: { possessions: 99 } },
      previous: summary({ 1: {}, 3: { possessions: 41 } }),
    });

    expect(holds).toEqual([]);
  });

  it("holds when the two have no team in common", () => {
    expect(check({ stats: { 1: {} }, previous: summary({ 2: {} }) }).holds).toEqual([
      expect.stringMatching(/no team in common/),
    ]);
  });
});

describe("league averages of a season's first snapshot", () => {
  it.each<[Partial<TeamStatColumns>, string | null]>([
    [{ ...BASELINE_2026 }, null],
    [{ ...BASELINE_2026, two_point_pct: BASELINE_2026.two_point_pct + 0.03 }, null],
    [{ ...BASELINE_2026, two_point_pct: BASELINE_2026.two_point_pct - 0.031 }, "two_point_pct"],
    [{ ...BASELINE_2026, possessions: BASELINE_2026.possessions + 3 }, null],
    [{ ...BASELINE_2026, possessions: BASELINE_2026.possessions + 3.1 }, "possessions"],
  ])("%j against 2026's", (stats, stat) => {
    const { holds } = check({ stats: { 1: stats }, previous: null });

    expect(holds).toEqual(stat ? [expect.stringMatching(new RegExp(`${stat}.*2026`))] : []);
  });
});

describe("games per team", () => {
  it.each([
    [4, true],
    [5, false],
  ])("a team with %i", (games, held) => {
    const { holds } = check({ stats: { 1: {}, 2: {} }, gamesPerTeam: { 2: games } });

    expect(holds).toEqual(held ? [expect.stringMatching(/Birch.*4/)] : []);
  });

  it("holds a team's third game ever when that is the only missing one", () => {
    const { holds } = check({ stats: { 1: {}, 2: {} }, gamesPerTeam: { 2: 2 }, gamesCounted: 2000, leftOut: 1 });

    expect(holds).toEqual([expect.stringMatching(/Birch.*2/)]);
  });
});

describe("stops", () => {
  it.each<[Partial<TeamStatColumns>, RegExp | null]>([
    [{ possessions: 39.9 }, /Birch.*possessions.*39\.9/],
    [{ possessions: 40 }, null],
    [{ possessions: 100 }, null],
    [{ possessions: 100.1 }, /Birch.*possessions.*100\.1/],
    [{ three_point_pct: 0 }, /Birch.*three_point_pct.*0/],
    [{ three_point_pct: 1 }, /Birch.*three_point_pct.*1/],
    [{ rpi_rank: 0 }, /Birch.*rpi_rank/],
    [{ schedule_strength_rank: 501 }, /Birch.*schedule_strength_rank/],
  ])("a value the database refuses: %j", (stats, message) => {
    const { stops } = check({ stats: { 1: {}, 2: stats } });

    expect(stops).toEqual(message ? [expect.stringMatching(message)] : []);
  });

  it.each(["no logo", "no mascot", "no primary colour"] as const)("a team with %s", (issue) => {
    const { stops, lines } = check({ changes: { needsAttention: [{ school: "Birch", issue }] } });

    expect(stops).toEqual([`Birch: ${issue}`]);
    expect(lines.find((line) => line.name === "Logo, mascot and main colour")?.passed).toBe(false);
  });

  it.each(["near-white primary colour", "colours swapped for readability", "placeholder logo"] as const)(
    "not for a team with a %s",
    (issue) => {
      expect(check({ changes: { needsAttention: [{ school: "Birch", issue }] } }).stops).toEqual([]);
    },
  );

  it("a row CBBD no longer lists", () => {
    expect(check({ changes: { dropped: [{ name: "Elm" }] } }).stops).toEqual([expect.stringMatching(/Elm/)]);
  });

  it("a frozen season with other teams than CBBD's, but not one with other names or colours", () => {
    const { stops } = check({
      frozen: true,
      changes: {
        cbbdOnly: ["Le Moyne"],
        differsFromCbbd: [
          { name: "Elm", field: "name", ours: "Elm", cbbd: null },
          { name: "Albany", field: "name", ours: "Albany", cbbd: "UAlbany" },
          { name: "Iowa", field: "mascot", ours: "Hawkeyes", cbbd: "Hawks" },
        ],
      },
    });

    expect(stops).toEqual([expect.stringMatching(/Elm/), expect.stringMatching(/Le Moyne/)]);
  });
});

describe("biggest changes", () => {
  it("lists what moved, largest first, per kind of stat", () => {
    const { biggestChanges } = check({
      stats: { 1: { two_point_pct: 0.52, possessions: 69.9, rpi_rank: 4 }, 2: { free_throw_pct: 0.7 } },
      previous: summary({ 1: { two_point_pct: 0.515 }, 2: {} }),
    });

    expect(biggestChanges).toEqual([
      { school: "Birch", stat: "free_throw_pct", from: 0.715, to: 0.7 },
      { school: "Alder", stat: "two_point_pct", from: 0.515, to: 0.52 },
      { school: "Alder", stat: "possessions", from: 69.6, to: 69.9 },
      { school: "Alder", stat: "rpi_rank", from: 1, to: 4 },
    ]);
  });

  it("keeps the 10 largest of each kind", () => {
    const ids = Array.from({ length: 12 }, (_, index) => index + 1);
    const stats = Object.fromEntries(
      ids.map((id) => [id, { schedule_strength_rank: 1 + id, rpi_rank: 1 + id, possessions: 69.6 + id / 10 }]),
    );
    const { biggestChanges } = check({ stats, previous: summary(Object.fromEntries(ids.map((id) => [id, {}]))) });

    for (const stat of ["possessions", "rpi_rank", "schedule_strength_rank"]) {
      expect(biggestChanges.filter((change) => change.stat === stat)).toHaveLength(10);
    }
    expect(biggestChanges.filter((change) => change.stat === "rpi_rank").map((change) => change.to)).toEqual([
      13, 12, 11, 10, 9, 8, 7, 6, 5, 4,
    ]);
  });

  it("is empty without a last snapshot", () => {
    expect(check().biggestChanges).toEqual([]);
  });
});

describe("the weeks of 2026", () => {
  const weekly = (index: number, previous: SnapshotSummary | null) =>
    check({
      stats: { 1: weeks[index].averages },
      gamesPerTeam: { 1: weeks[index].minGames },
      gamesCounted: weeks[index].gamesCounted,
      previous,
    }).holds;

  it("cover January to Selection Sunday", () => {
    expect(weeks).toHaveLength(12);
    expect(weeks[0].day).toBe("2025-12-31");
    expect(weeks[11]).toMatchObject({ day: "2026-03-15", gamesCounted: 5647 });
  });

  it("start with a first snapshot that is not held", () => {
    expect(weekly(0, null)).toEqual([]);
  });

  it.each(weeks.slice(1).map((week, index) => [week.day, index + 1] as const))("%s is not held", (_day, index) => {
    const last = weeks[index - 1];

    expect(weekly(index, summary({ 1: last.averages }, last.gamesCounted))).toEqual([]);
  });

  it("give the first-load baseline", () => {
    for (const [stat, value] of Object.entries(BASELINE_2026)) {
      expect(value, stat).toBeCloseTo(weeks[0].averages[stat as keyof TeamStatColumns], 3);
    }
  });
});

it("leagueAverages is the mean over teams", () => {
  const averages = leagueAverages([
    buildTeamStatColumns({ possessions: 60, rpi_rank: 1 }),
    buildTeamStatColumns({ possessions: 70, rpi_rank: 2 }),
  ]);

  expect(averages).toMatchObject({ possessions: 65, rpi_rank: 1.5 });
  expect(Object.keys(averages)).toHaveLength(14);
});
