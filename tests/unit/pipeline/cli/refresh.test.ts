// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RegistryProgram,
  RegistryTeam,
  SnapshotInfo,
  SnapshotPayload,
  SyncSeasonTeamsPayload,
  TeamStatColumns,
} from "@/models/teamRegistry";
import { refreshWithResult, runRefresh, type RefreshDeps } from "@/pipeline/cli/refresh";
import type { RefreshOptions, Target } from "@/pipeline/cli/target";
import { readStoredChecks } from "@/pipeline/checks";
import { CbbdError, type CbbdBoxScoreSide, type CbbdGame, type CbbdTeam, type CbbdTeamBoxScore } from "@/pipeline/sources/cbbd";
import { buildCbbdBoxScorePair, buildCbbdGame, buildStoredChecks, buildTeamStatColumns } from "@/tests/factories";
import infoFixture from "@/tests/fixtures/cbbd/info.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

const DAY = "2027-01-03";
/** Monday, once Sunday's games are over. */
const NOW = new Date("2027-01-04T10:00:00.000Z");
const RULES = { description: "Points per round", version: "1.0.0" };
const HOSTED: Target = {
  mode: "hosted",
  url: "https://abcdefghij.supabase.co",
  serviceKey: "secret-key",
  projectRef: "abcdefghij",
};
const LOCAL: Target = { mode: "local", url: "http://127.0.0.1:54321", serviceKey: "k", projectRef: null };

const cbbdTeam = (id: number, school: string): CbbdTeam => ({ ...teams2026[0], id, school, conferenceId: 2 });
const TEAMS = [cbbdTeam(1, "Alder"), cbbdTeam(2, "Birch"), cbbdTeam(3, "Cedar")];

/** Every pair meets four times in December: 12 games, 8 per team. */
const GAMES: CbbdGame[] = [0, 1, 2, 3].flatMap((round) =>
  [
    [1, 2],
    [3, 1],
    [2, 3],
  ].map(([homeTeamId, awayTeamId], index) => {
    const homeWins = (round + index) % 3 !== 0;
    return buildCbbdGame({
      id: 10 * (round + 1) + index,
      startDate: new Date(Date.UTC(2026, 11, 1 + 3 * round + index)).toISOString(),
      homeTeamId,
      awayTeamId,
      homePoints: homeWins ? 76 : 66,
      awayPoints: homeWins ? 66 : 76,
    });
  }),
);

const side = (
  [twoMade, twoTaken]: number[],
  [threeMade, threeTaken]: number[],
  [ftMade, ftTaken]: number[],
  fouls: number,
): CbbdBoxScoreSide => ({
  fieldGoals: { made: twoMade + threeMade, attempted: twoTaken + threeTaken },
  twoPointFieldGoals: { made: twoMade, attempted: twoTaken },
  threePointFieldGoals: { made: threeMade, attempted: threeTaken },
  freeThrows: { made: ftMade, attempted: ftTaken },
  rebounds: { offensive: 10, defensive: 22 },
  turnovers: { total: 12 },
  fouls: { total: fouls },
  possessions: 69,
});
// Close to 2026's averages, or a season's first snapshot would be held.
const WINNER = side([19, 36], [8, 23], [14, 20], 17); // 76 points
const LOSER = side([17, 34], [7, 22], [11, 15], 18); // 66 points

const boxesOf = (games: CbbdGame[]): CbbdTeamBoxScore[] =>
  games.flatMap((game) =>
    buildCbbdBoxScorePair(game).map((row) => {
      const won = (row.teamId === game.homeTeamId) === ((game.homePoints ?? 0) > (game.awayPoints ?? 0));
      return { ...row, teamStats: won ? WINNER : LOSER, opponentStats: won ? LOSER : WINNER };
    }),
  );

function options(overrides: Partial<RefreshOptions> = {}): RefreshOptions {
  return {
    season: 2027,
    day: null,
    final: false,
    draftOnly: false,
    refresh: false,
    local: false,
    write: true,
    confirmProject: "abcdefghij",
    ...overrides,
  };
}

function snapshot(overrides: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    id: "old",
    yearId: "y2027",
    year: 2027,
    source: "cbbd",
    asOf: "2026-12-27",
    status: "published",
    isFinal: false,
    checks: buildStoredChecks({ gamesCounted: 12 }),
    createdAt: "2026-12-28T11:00:00Z",
    publishedAt: "2026-12-28T11:00:01Z",
    ...overrides,
  };
}

const plainStats = () => new Map([1, 2, 3].map((id) => [id, buildTeamStatColumns()]));

/** An in-memory season. `calls` lists the reads and writes that matter, in order. */
function setup() {
  const calls: string[] = [];
  const printed: string[] = [];
  let programs: RegistryProgram[] = [];
  let teams: RegistryTeam[] = [];
  const snapshots: SnapshotInfo[] = [];
  const stats = new Map<string, Map<number, TeamStatColumns>>();
  const cbbd = { teams: TEAMS, games: GAMES, boxScores: boxesOf(GAMES) };
  let billable = 0;
  const spend = <T>(name: string, value: () => T) =>
    vi.fn(async () => {
      calls.push(name);
      billable++;
      return value();
    });

  const registry = {
    getYear: vi.fn<RefreshDeps["registry"]["getYear"]>(async (year) => ({ id: `y${year}`, year })),
    hasPublishedSnapshot: vi.fn(async () => snapshots.some(({ status }) => status === "published")),
    getPrograms: vi.fn(async () => programs),
    getConferences: vi.fn(async () => [{ id: "c1", key: "acc", conference: "ACC", cbbd_conference_id: 2 }]),
    getTeams: vi.fn(async () => {
      calls.push("getTeams");
      return teams;
    }),
    ensureSeason: vi.fn<RefreshDeps["registry"]["ensureSeason"]>(async (year) => {
      calls.push("ensureSeason");
      return { id: `y${year}`, created: false };
    }),
    getLatestSchools: vi.fn(async () => []),
    getPreviousConferences: vi.fn(async () => new Map<string, string>()),
    syncSeasonTeams: vi.fn(async (payload: SyncSeasonTeamsPayload) => {
      calls.push("syncSeasonTeams");
      programs = [
        ...programs,
        ...payload.new_programs.map(({ name, cbbd_team_id }) => ({
          id: `program-${cbbd_team_id}`,
          slug: name.toLowerCase(),
          name,
          cbbd_team_id,
        })),
      ];
      teams = [
        ...teams,
        ...payload.teams.map(({ program_id, cbbd_team_id, ...details }) => {
          const program = program_id ?? `program-${cbbd_team_id}`;
          return { id: `team-${program}`, program_id: program, ...details };
        }),
      ];
      return {
        conferences_linked: 0,
        programs_linked: 0,
        programs_created: payload.new_programs.length,
        programs_renamed: 0,
        teams_inserted: payload.teams.length,
        teams_updated: 0,
      };
    }),
  };

  const repository = {
    listSnapshots: vi.fn(async () => [...snapshots]),
    getSnapshot: vi.fn(async (id: string) => snapshots.find((entry) => entry.id === id) ?? null),
    getStatsByCbbdId: vi.fn(async (id: string) => stats.get(id) ?? plainStats()),
    ingest: vi.fn(async (payload: SnapshotPayload) => {
      calls.push("ingest");
      const id = `s${snapshots.length + 1}`;
      snapshots.unshift(
        snapshot({ id, asOf: payload.as_of, status: "draft", publishedAt: null, checks: payload.checks }),
      );
      stats.set(
        id,
        new Map(payload.teams.map(({ team_id, ...columns }) => [Number(team_id.replace("team-program-", "")), columns])),
      );
      return id;
    }),
    publish: vi.fn(async (id: string, final: boolean) => {
      calls.push(`publish ${id} ${final}`);
      const draft = snapshots.find((entry) => entry.id === id);
      if (draft) Object.assign(draft, { status: "published", isFinal: final, publishedAt: "2027-01-04T10:01:00Z" });
    }),
  };

  const client = {
    info: vi.fn(async () => {
      calls.push("info");
      return { ...infoFixture, remainingCalls: 980 };
    }),
    reserve: vi.fn(async () => ({ uncached: 2, remainingCalls: 990 })),
    teams: spend("teams", () => cbbd.teams),
    conferences: spend("conferences", () => [{ id: 2, name: "ACC", abbreviation: "ACC", shortName: "ACC" }]),
    games: spend("games", () => cbbd.games),
    teamBoxScores: spend("boxes", () => cbbd.boxScores),
    billableCalls: () => billable,
  };

  const deps: RefreshDeps = {
    registry,
    snapshots: repository,
    client,
    linkFile: { conferences: { acc: 2 }, programs: {} },
    colourOverrides: {},
    logoSlugs: new Set(["alder", "birch"]),
    scoringRules: RULES,
    target: HOSTED,
    now: () => NOW,
    print: (text) => void printed.push(text),
  };
  const writes = () => calls.filter((call) => /^(sync|ingest|publish)/.test(call));
  return {
    deps,
    registry,
    repository,
    client,
    cbbd,
    calls,
    writes,
    snapshots,
    stats,
    output: () => printed.join("\n"),
    clear() {
      calls.length = 0;
      printed.length = 0;
    },
  };
}

type World = ReturnType<typeof setup>;

/** Alder and Birch's last game loses a box score: 1 of 12 games is more than 1%. */
function loseABoxScore({ cbbd }: World) {
  cbbd.boxScores = cbbd.boxScores.slice(0, -1);
}

function withoutMascot({ cbbd }: World) {
  cbbd.teams = cbbd.teams.map((team) => (team.school === "Alder" ? { ...team, mascot: null } : team));
}

let world: World;
const run = (overrides: Partial<RefreshOptions> = {}) => runRefresh(options(overrides), world.deps);

beforeEach(() => {
  world = setup();
});

describe("a run that writes", () => {
  it("syncs the teams, reads them again, saves a draft and publishes it", async () => {
    expect(await run()).toBe(0);

    const { calls, output, repository } = world;
    expect(calls.slice(calls.indexOf("syncSeasonTeams"))).toEqual([
      "syncSeasonTeams",
      "getTeams",
      "ingest",
      "publish s1 false",
      "info",
    ]);
    const [payload] = repository.ingest.mock.calls[0];
    expect(payload).toMatchObject({ year: 2027, source: "cbbd", as_of: DAY });
    expect(payload.teams.map((team) => team.team_id).sort()).toEqual([
      "team-program-1",
      "team-program-2",
      "team-program-3",
    ]);
    expect(readStoredChecks(payload.checks)).toMatchObject({ gamesCounted: 12, holds: [] });
    expect(output()).toContain("**Published.**");
    expect(output()).toContain("- Snapshot: s1");
    expect(output()).toContain("- Cedar: no logo file");
    expect(output()).toContain("## Team sync (open, written)");
    expect(output()).toContain("used this run: 4, left this month: 980");
    expect(output()).not.toContain("secret-key");
  });

  it("asks CBBD for the day's games up to 10:00 UTC", async () => {
    await run({ day: "2027-01-02" });

    expect(world.client.games).toHaveBeenCalledExactlyOnceWith(2027, "2027-01-03T10:00:00.000Z");
    expect(world.client.teamBoxScores).toHaveBeenCalledExactlyOnceWith(2027, "2027-01-03T10:00:00.000Z");
    expect(world.repository.ingest.mock.calls[0][0].as_of).toBe("2027-01-02");
  });

  it("skips the sync when it has no changes", async () => {
    await run({ day: "2027-01-02" });
    world.clear();

    expect(await run()).toBe(0);

    expect(world.writes()).toEqual(["ingest", "publish s2 false"]);
    expect(world.output()).toContain("## Team sync (frozen, nothing to write)");
  });

  it("holds a draft that fails a check", async () => {
    loseABoxScore(world);

    expect(await run()).toBe(2);

    expect(world.writes()).toEqual(["syncSeasonTeams", "ingest"]);
    expect(world.output()).toContain("**Held.**");
    expect(world.output()).toContain("npm run stats:publish -- --snapshot s1 --write --confirm-project abcdefghij");
    const [payload] = world.repository.ingest.mock.calls[0];
    expect(payload.checks.holds).toEqual([expect.stringMatching(/missing/)]);
    expect(payload.checks.leftOut).toHaveLength(1);
  });

  it("never publishes with --draft-only, and still shows the holds", async () => {
    expect(await run({ draftOnly: true })).toBe(0);
    expect(world.writes()).toEqual(["syncSeasonTeams", "ingest"]);
    expect(world.output()).toContain("**Draft saved**");
    world.clear();
    loseABoxScore(world);

    expect(await run({ draftOnly: true })).toBe(0);
    expect(world.writes()).toEqual(["ingest"]);
    expect(world.output()).toMatch(/\*\*Draft saved\*\*[^]*- games are missing/);
  });

  it("publishes the final snapshot with --final", async () => {
    expect(await run({ final: true })).toBe(0);

    expect(world.writes()).toEqual(["syncSeasonTeams", "ingest", "publish s1 true"]);
  });
});

describe("refreshWithResult", () => {
  const refresh = () => {
    const printed: string[] = [];
    world.deps.print = (text) => void printed.push(text);
    return refreshWithResult(options(), world.deps).then((result) => ({ ...result, lastPrinted: printed.at(-1) }));
  };

  it("returns a published run's snapshot and its report", async () => {
    const { lastPrinted, ...result } = await refresh();

    expect(result).toEqual({ code: 0, outcome: { kind: "published", snapshotId: "s1" }, report: lastPrinted });
    expect(result.report).toContain("**Published.**");
  });

  it("returns a held run's draft", async () => {
    loseABoxScore(world);

    expect(await refresh()).toMatchObject({ code: 2, outcome: { kind: "held", snapshotId: "s1" } });
  });

  it("returns why a run stopped", async () => {
    world.client.games.mockRejectedValue(new CbbdError("CBBD is down", 503));

    const { lastPrinted, ...result } = await refresh();

    expect(result).toEqual({
      code: 1,
      outcome: { kind: "stopped", problems: ["CBBD is down"] },
      report: lastPrinted,
    });
  });
});

describe("nothing to do", () => {
  beforeEach(async () => {
    await run();
    world.clear();
  });

  it("when the live snapshot has the same day and stats", async () => {
    expect(await run()).toBe(0);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("**Nothing to do.**");
  });

  it("also in a dry run", async () => {
    expect(await run({ write: false })).toBe(0);

    expect(world.output()).toContain("would do nothing");
  });

  it("but --final writes", async () => {
    expect(await run({ final: true })).toBe(0);

    expect(world.writes()).toEqual(["ingest", "publish s2 true"]);
  });

  it("but another day is written", async () => {
    world.deps.now = () => new Date("2027-01-05T10:00:00.000Z");

    expect(await run()).toBe(0);

    expect(world.writes()).toEqual(["ingest", "publish s2 false"]);
  });

  it("but the same day with other stats is written", async () => {
    world.cbbd.boxScores = structuredClone(world.cbbd.boxScores);
    world.cbbd.boxScores[0].teamStats.possessions = 70;

    expect(await run()).toBe(0);

    expect(world.writes()).toEqual(["ingest", "publish s2 false"]);
  });
});

describe("what it compares with", () => {
  it("is the last published CBBD snapshot, not a draft or TeamRankings'", async () => {
    world.snapshots.push(
      snapshot({ id: "draft", asOf: "2027-01-02", status: "draft", publishedAt: null }),
      snapshot({ id: "last", publishedAt: "2026-12-28T11:00:01Z" }),
      snapshot({ id: "earlier", publishedAt: "2026-12-21T11:00:01Z" }),
      snapshot({ id: "tr", source: "teamrankings", publishedAt: "2026-12-29T11:00:01Z" }),
    );

    await run({ write: false });

    expect(world.repository.getStatsByCbbdId).toHaveBeenCalledExactlyOnceWith("last");
  });

  it("holds a run that counts fewer games", async () => {
    await run({ day: "2027-01-02" });
    world.clear();
    world.cbbd.games = GAMES.slice(0, -1);

    expect(await run()).toBe(2);

    expect(world.output()).toContain("11 games counted, fewer than the last snapshot's 12");
  });
});

describe("a dry run", () => {
  it("writes nothing and says it would publish", async () => {
    expect(await run({ write: false })).toBe(0);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("this run would publish");
    expect(world.output()).toContain("## Team sync (open, dry run)");
  });

  it("exits 2 when it would hold", async () => {
    loseABoxScore(world);

    expect(await run({ write: false })).toBe(2);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("save a draft and hold it");
  });

  it.each<[string, Partial<RefreshOptions>, () => void, string]>([
    [
      "a season with a final snapshot, even when its stats are the same",
      {},
      () => void Object.assign(world.snapshots[0], { isFinal: true }),
      "2027 has a final snapshot",
    ],
    [
      "a day before the live snapshot's",
      { day: "2027-01-02" },
      () => {},
      "the live snapshot is of 2027-01-03, later than 2027-01-02",
    ],
  ])("still checks everything, but says --write would refuse %s", async (_case, overrides, change, reason) => {
    await run();
    world.clear();
    change();

    expect(await run({ ...overrides, write: false })).toBe(1);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain(`With \`--write\` this run would be refused: ${reason}`);
    expect(world.output()).not.toContain("would publish");
    expect(world.output()).toContain("- passed: Missing games");
  });

  it("says who creates the next season, and still checks everything (the December check)", async () => {
    world.registry.getYear.mockResolvedValue(null);
    world.deps.now = () => new Date("2026-12-31T11:17:00.000Z");

    expect(await run({ write: false })).toBe(1);

    expect(world.output()).toContain("Season N is created from January 1 of N, 10:00 UTC");
    expect(world.output()).toContain("- passed: Values in range");
    expect(world.registry.ensureSeason).not.toHaveBeenCalled();
  });

  it.each<[string, boolean, number, string]>([
    ["the current season on the hosted project", false, 2027, "2027-01-04T10:00:00.000Z"],
    ["any season on a local database", true, 2027, "2028-05-01T10:00:00.000Z"],
  ])("doesn't call a missing year a refusal for %s, where --write adds it", async (_case, local, season, now) => {
    if (local) world.deps.target = LOCAL;
    world.registry.getYear.mockResolvedValue(null);
    world.deps.now = () => new Date(now);

    expect(await run({ local, season, day: DAY, write: false })).toBe(0);

    expect(world.output()).toContain("this run would publish");
    expect(world.registry.ensureSeason).not.toHaveBeenCalled();
  });

  it("reaches the checks for a season with a final snapshot", async () => {
    world.snapshots.push(snapshot({ isFinal: true }));
    // Its rows are missing, so this season stops, but only after the checks.
    expect(await run({ write: false })).toBe(1);
    expect(world.output()).toContain("- Alder: CBBD lists it, but the frozen season has no row for it");
  });
});

describe("a run that stops writes nothing", () => {
  it.each<[string, (world: World) => void, string]>([
    ["a team without a mascot", withoutMascot, "- Alder: no mascot"],
    [
      "contradictory games",
      ({ cbbd }) => (cbbd.games = [...GAMES, GAMES[0]]),
      `- game ${GAMES[0].id} is listed twice`,
    ],
    ["a CBBD error", ({ client }) => client.games.mockRejectedValue(new CbbdError("CBBD is down", 503)), "- CBBD is down"],
    [
      "a team sync that can't be planned",
      ({ deps }) => (deps.linkFile = { conferences: { sec: 2 }, programs: {} }),
      '- link file: "sec" is not one of our conference keys',
    ],
    [
      "a failed database read",
      ({ repository }) => repository.listSnapshots.mockRejectedValue(new Error("Failed to read rows: boom")),
      "- Failed to read rows: boom",
    ],
  ])("%s", async (_case, change, message) => {
    change(world);

    expect(await run()).toBe(1);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("**Stopped.** Nothing was written.");
    expect(world.output()).toContain(message);
    expect(world.output()).not.toMatch(/Team sync \(\w+, written\)/);
  });

  it("with the team sync's report when it was planned", async () => {
    withoutMascot(world);

    await run();

    expect(world.output()).toContain("## Team sync (open, not written)");
  });
});

describe("refusals before any CBBD call", () => {
  it.each<[string, Partial<RefreshOptions>, (world: World) => void, RegExp]>([
    [
      "a mistyped season without a row",
      { season: 2028 },
      ({ registry }) => registry.getYear.mockResolvedValue(null),
      /there is no 2028 season: a run creates only the current one, 2027\. Season N is created from January 1 of N, 10:00 UTC/,
    ],
    [
      "next season on December 31",
      {},
      ({ registry, deps }) => {
        registry.getYear.mockResolvedValue(null);
        deps.now = () => new Date("2026-12-31T11:17:00.000Z");
      },
      /there is no 2027 season: a run creates only the current one, 2026\./,
    ],
    [
      "a season with a final snapshot",
      {},
      ({ snapshots }) => void snapshots.push(snapshot({ isFinal: true })),
      /2027 has a final snapshot/,
    ],
    [
      "a day before the live snapshot's",
      { day: "2026-12-26" },
      ({ snapshots }) => void snapshots.push(snapshot()),
      /live snapshot is of 2026-12-27/,
    ],
    ["a day that isn't over", { day: "2027-01-04" }, () => {}, /2027-01-04 isn't over/],
    ["a day that isn't over in a dry run", { day: "2027-01-04", write: false }, () => {}, /2027-01-04 isn't over/],
  ])("%s", async (_case, overrides, change, message) => {
    change(world);

    expect(await run(overrides)).toBe(1);

    expect(world.output()).toMatch(message);
    expect(world.calls).toEqual([]);
    expect(world.output()).not.toContain("## API calls");
  });

  it("but an older day may be saved as a draft", async () => {
    world.snapshots.push(snapshot({ asOf: "2027-01-03" }));

    await run({ day: "2027-01-02", draftOnly: true, write: false });
    await run({ day: "2027-01-02", draftOnly: true });

    expect(world.output()).not.toContain("live snapshot is of");
  });
});

describe("a season without a row", () => {
  beforeEach(() => {
    world.registry.getYear.mockResolvedValue(null);
    world.registry.ensureSeason.mockImplementation(async (year) => {
      world.calls.push("ensureSeason");
      return { id: `y${year}`, created: true };
    });
  });
  const written = () => world.calls.filter((call) => /^(ensureSeason|sync|ingest|publish)/.test(call));

  it("is created after the checks and before the team sync", async () => {
    expect(await run()).toBe(0);

    expect(written()).toEqual(["ensureSeason", "syncSeasonTeams", "ingest", "publish s1 false"]);
    expect(world.calls.indexOf("ensureSeason")).toBeGreaterThan(world.calls.indexOf("boxes"));
    expect(world.registry.ensureSeason).toHaveBeenCalledExactlyOnceWith(2027, RULES);
    expect(world.registry.getTeams).toHaveBeenLastCalledWith("y2027");
    expect(world.output()).toContain("## Team sync (open, written)");
    expect(world.output()).not.toContain("There is no 2027 season yet");
  });

  it("isn't created by a run that a check stops", async () => {
    withoutMascot(world);

    expect(await run()).toBe(1);

    expect(written()).toEqual([]);
  });

  it("fails the run when it can't be created", async () => {
    world.registry.ensureSeason.mockRejectedValue(new Error("Failed to create season 2027: boom"));

    expect(await run()).toBe(1);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("**Failed.** Failed to create season 2027: boom");
    expect(world.output()).toContain("No earlier write.");
  });

  it("is named when the team sync after it fails", async () => {
    world.registry.syncSeasonTeams.mockRejectedValue(new Error("boom"));

    const { outcome, report } = await refreshWithResult(options(), world.deps);

    expect(outcome).toMatchObject({ kind: "failed", done: ["season"] });
    expect(report).toContain("Went through before that: the season.");
  });

  it("is created the same way on a local database, whatever the season", async () => {
    world.deps.target = LOCAL;
    world.deps.ensureLocalReference = async () => void world.calls.push("ensureLocalReference");
    world.deps.now = () => new Date("2028-05-01T10:00:00.000Z");

    expect(await run({ local: true, day: DAY })).toBe(0);

    expect(world.registry.ensureSeason).toHaveBeenCalledExactlyOnceWith(2027, RULES);
    expect(written()[0]).toBe("ensureSeason");
  });
});

it("checks on every write that the season is complete, so a half-made one heals", async () => {
  await run();

  expect(world.registry.ensureSeason).toHaveBeenCalledOnce();
  expect(world.output()).toContain("**Published.**");
});

describe("a write that fails", () => {
  it("the team sync", async () => {
    world.registry.syncSeasonTeams.mockRejectedValue(new Error("no answer (the write may have gone through; x)"));

    expect(await run()).toBe(1);

    expect(world.writes()).toEqual([]);
    expect(world.output()).toContain("**Failed.** no answer (the write may have gone through; x)");
    expect(world.output()).toContain("No earlier write.");
  });

  it("the draft, after the team sync", async () => {
    world.repository.ingest.mockRejectedValue(new Error("Failed to save the snapshot: boom"));

    expect(await run()).toBe(1);

    expect(world.writes()).toEqual(["syncSeasonTeams"]);
    expect(world.output()).toContain("Went through before that: the team sync.");
    expect(world.output()).toContain("## Team sync (open, written)");
  });

  it("the publishing, after the draft", async () => {
    world.repository.publish.mockRejectedValue(new Error("Failed to publish the snapshot: boom"));

    expect(await run()).toBe(1);

    expect(world.output()).toContain("Went through before that: the team sync, the draft.");
    expect(world.output()).toContain("npm run stats:publish -- --snapshot s1 --write --confirm-project abcdefghij");
  });

  it("doesn't claim a sync that had nothing to write", async () => {
    await run({ day: "2027-01-02" });
    world.clear();
    world.repository.publish.mockRejectedValue(new Error("boom"));

    expect(await run()).toBe(1);

    expect(world.output()).toContain("Went through before that: the draft.");
  });
});

describe("the quota lookup at the end", () => {
  it("doesn't hide a finished write when it fails", async () => {
    world.client.info.mockRejectedValue(new Error("down"));

    expect(await run()).toBe(0);

    expect(world.output()).toContain("**Published.**");
    expect(world.output()).toContain("left this month: unknown");
  });

  it("comes after a line that says the writes went through, in case it hangs", async () => {
    let before = "";
    world.client.info.mockImplementation(async () => {
      before = world.output();
      return infoFixture;
    });

    await run();

    expect(before).toBe("Snapshot s1 is published. The report follows.\n");
  });
});

describe("the local reference rows", () => {
  let ensure: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    ensure = vi.fn(async () => void world.calls.push("ensureLocalReference"));
    world.deps.ensureLocalReference = ensure;
    world.deps.target = LOCAL;
  });

  it("go in before anything is read, so an empty database can be planned", async () => {
    world.registry.getConferences.mockImplementation(async () =>
      ensure.mock.calls.length ? [{ id: "c1", key: "acc", conference: "ACC", cbbd_conference_id: 2 }] : [],
    );

    expect(await run({ local: true })).toBe(0);

    expect(world.calls[0]).toBe("ensureLocalReference");
  });

  it("are never written in a dry run or on the hosted project", async () => {
    await run({ local: true, write: false });
    world.deps.target = HOSTED;
    await run();

    expect(ensure).not.toHaveBeenCalled();
  });

  it("fail the run without a claim that nothing was written", async () => {
    ensure.mockRejectedValue(new Error("Failed to add local programs: boom"));

    expect(await run({ local: true })).toBe(1);

    expect(world.calls).toEqual([]);
    expect(world.output()).toContain("**Failed.** Failed to add local programs: boom");
    expect(world.output()).not.toContain("Nothing was written");
  });

  it("are asked for by a dry run on an empty local database", async () => {
    world.registry.getConferences.mockResolvedValue([]);

    expect(await run({ local: true, write: false })).toBe(1);

    expect(world.output()).toContain("the local database is empty: run this command with --write first");
    expect(world.calls).toEqual([]);
  });
});
