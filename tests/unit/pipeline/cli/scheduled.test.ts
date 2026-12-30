// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { School, SnapshotInfo } from "@/models/teamRegistry";
import type { RefreshResult } from "@/pipeline/cli/refresh";
import { createSeason, runScheduled, type ScheduledDeps, type Season } from "@/pipeline/cli/scheduled";
import type { ScheduledOptions } from "@/pipeline/cli/target";
import { decideTodo, readIssueKey, type TodoIssue } from "@/pipeline/schedule";

const RUN_URL = "https://github.com/owner/repo/actions/runs/1";
const SECRET = "abc123def";
const HELD_ID = "0b7c0f5e-3c1a-4d53-9a58-0f1f2f3f4f5f";

type RefreshRun = Parameters<Season["refresh"]>[0];

function snapshot(overrides: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    id: "live",
    yearId: "y2027",
    year: 2027,
    source: "cbbd",
    asOf: "2026-12-31",
    status: "published",
    isFinal: false,
    checks: null,
    createdAt: "2027-01-01T11:17:00Z",
    publishedAt: "2027-01-01T11:17:01Z",
    ...overrides,
  };
}

const published = (snapshotId = "new"): RefreshResult => ({
  code: 0,
  outcome: { kind: "published", snapshotId },
  report: "REPORT published",
});
const held = (snapshotId = HELD_ID): RefreshResult => ({
  code: 2,
  outcome: { kind: "held", snapshotId },
  report: "REPORT held",
});
const stopped = (problem = "CBBD is down"): RefreshResult => ({
  code: 1,
  outcome: { kind: "stopped", problems: [problem] },
  report: `REPORT stopped: ${problem}`,
});
const failed: RefreshResult = {
  code: 1,
  outcome: { kind: "failed", message: "boom", done: [] },
  report: "REPORT failed",
};
const dryRun: RefreshResult = {
  code: 0,
  outcome: { kind: "dry run", would: "publish" },
  report: "REPORT dry run",
};

const DUKE = { slug: "duke", name: "Duke" };
const LE_MOYNE = { slug: "le-moyne", name: "Le Moyne" };

/** The to-do issue as the job left it when these schools were all there were. */
function todoFor(schools: School[], logoSlugs: ReadonlySet<string>): TodoIssue {
  const action = decideTodo(null, schools, logoSlugs);
  if (action.kind !== "create") throw new Error("no text");
  return { number: 9, body: action.body, open: true };
}

/** A job on a clock, with one issue tracker. `calls` lists everything it did outside, in order. */
function setup() {
  const calls: string[] = [];
  const printed: string[] = [];
  const state = {
    now: "2027-01-05T11:17:00.000Z",
    snapshots: [snapshot()],
    issue: null as { number: number; body: string } | null,
    schools: [DUKE],
    logoSlugs: new Set(["duke"]),
    todo: todoFor([DUKE], new Set(["duke"])) as TodoIssue | null,
  };
  const comments: string[] = [];
  const todoComments: string[] = [];
  const log = <Args extends unknown[], T>(name: string, value: (...args: Args) => T) =>
    vi.fn(async (...args: Args) => {
      calls.push(name);
      return value(...args);
    });

  const season = {
    snapshotsOf: vi.fn<Season["snapshotsOf"]>(async () => state.snapshots),
    getSnapshot: vi.fn<Season["getSnapshot"]>(async (id) => state.snapshots.find((entry) => entry.id === id) ?? null),
    refresh: log("refresh", (_run: RefreshRun) => published()),
    release: log("release", (_run: Parameters<Season["release"]>[0]): { code: 0 | 1; report: string } => ({
      code: 0,
      report: "REPORT released",
    })),
    checkCbbd: log("checkCbbd", (_season: number, _day: string) => "REPORT check"),
    schools: vi.fn<Season["schools"]>(async () => state.schools),
  };
  const github = {
    findOpenIssue: log("findOpenIssue", () => state.issue),
    openIssue: log("openIssue", (body: string) => {
      state.issue = { number: 7, body };
    }),
    updateIssue: vi.fn(async (number: number, body: string) => {
      calls.push(number === 9 ? "updateTodo" : "updateIssue");
      const issue = number === 9 ? state.todo : state.issue;
      if (issue) issue.body = body;
    }),
    findTodo: log("findTodo", () => state.todo && { ...state.todo }),
    createTodo: log("createTodo", (body: string) => {
      state.todo = { number: 9, body, open: true };
    }),
    reopenIssue: log("reopenTodo", (_number: number) => {
      if (state.todo) state.todo.open = true;
    }),
    comment: vi.fn(async (number: number, body: string) => {
      calls.push(number === 9 ? "commentTodo" : "comment");
      (number === 9 ? todoComments : comments).push(body);
    }),
    closeIssue: log("closeIssue", (_number: number) => {
      state.issue = null;
    }),
    keepScheduleOn: log("keepScheduleOn", () => {}),
  };
  const deps = {
    now: () => new Date(state.now),
    openSeason: vi.fn(() => season),
    github,
    checkIn: log("checkIn", (): string | null => null),
    logoSlugs: () => state.logoSlugs,
    secrets: [SECRET],
    runUrl: RUN_URL,
    print: (text: string) => void printed.push(text),
  } satisfies ScheduledDeps;
  return { state, calls, comments, todoComments, season, github, deps, output: () => printed.join("\n") };
}

let world: ReturnType<typeof setup>;
beforeEach(() => {
  world = setup();
});

const run = (overrides: Partial<ScheduledOptions> = {}) =>
  runScheduled({ release: null, local: false, write: true, confirmProject: "ref", ...overrides }, world.deps);
const issueAbout = (key: string) => {
  world.state.issue = { number: 7, body: `<!-- team-stats-job: ${key} -->\ntext` };
};
const everythingDone = () => {
  world.state.snapshots = [snapshot({ id: "final", asOf: "2027-03-14", isFinal: true })];
};

describe("a day that is due", () => {
  it("is published, and the run checks in last", async () => {
    expect(await run()).toBe(0);

    expect(world.season.snapshotsOf).toHaveBeenCalledWith(2027);
    expect(world.season.refresh).toHaveBeenCalledExactlyOnceWith({
      season: 2027,
      day: "2027-01-03",
      final: false,
      write: true,
    });
    expect(world.calls).toEqual(["findOpenIssue", "refresh", "keepScheduleOn", "findTodo", "checkIn"]);
    expect(world.output()).toContain("Published the stats of 2027-01-03.");
    expect(world.output().match(/REPORT published/g)).toHaveLength(1);
  });

  it("is the final snapshot from Selection Sunday on", async () => {
    world.state.now = "2027-03-15T11:17:00.000Z";

    await run();

    expect(world.season.refresh).toHaveBeenCalledWith({ season: 2027, day: "2027-03-14", final: true, write: true });
  });

  it("closes the issue once it is published", async () => {
    issueAbout("2027-01-03");

    expect(await run()).toBe(0);

    expect(world.calls).toEqual(["findOpenIssue", "refresh", "comment", "closeIssue", "keepScheduleOn", "findTodo", "checkIn"]);
    expect(world.comments).toEqual(["Published the stats of 2027-01-03."]);
  });

  it.each([held(), stopped(), failed])("only prints a problem on its first morning: $outcome.kind", async (result) => {
    world.state.now = "2027-01-04T11:17:00.000Z";
    world.season.refresh.mockResolvedValueOnce(result);

    expect(await run()).toBe(0);

    expect(world.github.openIssue).not.toHaveBeenCalled();
    expect(world.deps.checkIn).toHaveBeenCalledOnce();
    expect(world.output()).toContain(result.report);
  });

  it.each([held(), stopped(), failed])("opens an issue on the second: $outcome.kind", async (result) => {
    world.season.refresh.mockResolvedValueOnce(result);

    expect(await run()).toBe(0);

    const body = world.state.issue?.body ?? "";
    expect(readIssueKey(body)).toBe("2027-01-03");
    expect(body).toContain("2027-01-03");
    expect(body).toContain(result.report);
    expect(body).toContain(RUN_URL);
    expect(body).toMatch(/tries again tomorrow/);
    expect(world.deps.checkIn).toHaveBeenCalledOnce();
  });

  it("says how to release a held draft", async () => {
    world.season.refresh.mockResolvedValueOnce(held());

    await run();

    const body = world.state.issue?.body ?? "";
    expect(body.slice(0, body.indexOf("REPORT"))).toContain(HELD_ID);
    expect(body).toContain("Release a held draft");
    expect(body).toMatch(/changes every morning/);
  });

  it("is reported even when the refresh itself crashes", async () => {
    world.season.refresh.mockRejectedValueOnce(new Error("no link file"));

    expect(await run()).toBe(0);

    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("2027-01-03");
    expect(world.state.issue?.body).toContain("no link file");
  });
});

describe("nothing due", () => {
  it("asks CBBD nothing and checks in", async () => {
    world.state.now = "2027-01-06T11:17:00.000Z";
    world.state.snapshots = [snapshot({ asOf: "2027-01-03" })];

    expect(await run()).toBe(0);

    expect(world.calls).toEqual(["findOpenIssue", "keepScheduleOn", "findTodo", "checkIn"]);
    expect(world.output()).toContain("Nothing is due");
  });

  it("closes an issue that was solved by hand", async () => {
    issueAbout("2027-01-03");
    world.state.snapshots = [snapshot({ asOf: "2027-01-04" })];

    await run();

    expect(world.state.issue).toBeNull();
    expect(world.season.refresh).not.toHaveBeenCalled();
  });
});

describe("the off-season check", () => {
  beforeEach(everythingDone);

  it.each([
    ["2027-04-05T11:17:00.000Z", 1],
    ["2027-11-05T11:17:00.000Z", 1],
    ["2027-04-06T11:17:00.000Z", 0],
    ["2027-03-20T11:17:00.000Z", 0],
  ])("on %s runs %i times", async (now, times) => {
    world.state.now = now;

    expect(await run()).toBe(0);

    expect(world.season.checkCbbd).toHaveBeenCalledTimes(times);
    if (times) expect(world.season.checkCbbd).toHaveBeenCalledWith(2027, "2027-03-14");
    expect(world.season.refresh).not.toHaveBeenCalled();
    expect(world.deps.checkIn).toHaveBeenCalledOnce();
  });

  it("opens an issue at once when it fails, and runs daily until it passes", async () => {
    world.state.now = "2027-06-05T11:17:00.000Z";
    world.season.checkCbbd.mockRejectedValueOnce(new Error("invalid response"));
    await run();
    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("cbbd-check");
    expect(world.state.issue?.body).toContain("invalid response");

    world.state.now = "2027-06-06T11:17:00.000Z";
    await run();

    expect(world.season.checkCbbd).toHaveBeenCalledTimes(2);
    expect(world.state.issue).toBeNull();
  });

  it("isn't forgotten when an outage takes its issue over", async () => {
    world.state.now = "2027-12-05T11:17:00.000Z";
    world.season.refresh.mockResolvedValue(stopped("New School: no mascot"));
    await run();
    world.state.now = "2027-12-06T11:17:00.000Z";
    world.season.snapshotsOf.mockRejectedValueOnce(new Error("the database is down"));
    await run();
    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("setup");

    world.state.now = "2027-12-07T11:17:00.000Z";
    await run();

    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("cbbd-check");
    expect(world.state.issue?.body).toContain("New School: no mascot");
  });

  it("in December tries the coming season instead, without writing", async () => {
    world.state.now = "2027-12-05T11:17:00.000Z";
    world.season.refresh.mockResolvedValueOnce({ ...dryRun, code: 1 });

    expect(await run()).toBe(0);

    expect(world.season.checkCbbd).not.toHaveBeenCalled();
    expect(world.season.refresh).toHaveBeenCalledExactlyOnceWith({
      season: 2028,
      day: null,
      final: false,
      write: false,
    });
    expect(world.github.openIssue).not.toHaveBeenCalled();
  });

  it("in December reports only what stops a season", async () => {
    world.state.now = "2027-12-05T11:17:00.000Z";
    world.season.refresh.mockResolvedValueOnce(stopped("New School: no mascot"));

    expect(await run()).toBe(0);

    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("cbbd-check");
    expect(world.state.issue?.body).toContain("New School: no mascot");
  });
});

describe("when it can't tell what is due", () => {
  it.each<[string, () => void]>([
    [
      "a secret is missing",
      () =>
        world.deps.openSeason.mockImplementation(() => {
          throw new Error("it broke");
        }),
    ],
    ["the database is down", () => world.season.snapshotsOf.mockRejectedValue(new Error("it broke"))],
  ])("opens an issue at once: %s", async (_case, change) => {
    world.state.now = "2027-01-04T11:17:00.000Z";
    change();

    expect(await run()).toBe(0);

    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("setup");
    expect(world.state.issue?.body).toContain("it broke");
    expect(world.season.refresh).not.toHaveBeenCalled();
    expect(world.deps.checkIn).toHaveBeenCalledOnce();
  });
});

describe("without --write", () => {
  const NOTHING_OUTSIDE = /Issue|issue|Todo|keepScheduleOn|checkIn|comment/;

  it("dry-runs what is due and touches nothing else", async () => {
    world.season.refresh.mockResolvedValueOnce(dryRun);

    expect(await run({ write: false })).toBe(0);

    expect(world.season.refresh).toHaveBeenCalledWith({ season: 2027, day: "2027-01-03", final: false, write: false });
    expect(world.calls.filter((call) => NOTHING_OUTSIDE.test(call))).toEqual([]);
    expect(world.output()).toContain("REPORT dry run");
  });

  it("works without a GitHub client and returns 0 even for a problem", async () => {
    world.season.refresh.mockResolvedValueOnce(stopped());

    expect(
      await runScheduled(
        { release: null, local: false, write: false, confirmProject: null },
        { ...world.deps, github: null },
      ),
    ).toBe(0);

    expect(world.output()).toContain("REPORT stopped");
  });

  it("always runs the off-season check outside the season", async () => {
    everythingDone();
    world.state.now = "2027-07-20T11:17:00.000Z";
    await run({ write: false });
    expect(world.season.checkCbbd).toHaveBeenCalledOnce();

    world.state.now = "2027-12-20T11:17:00.000Z";
    await run({ write: false });
    expect(world.season.refresh).toHaveBeenCalledExactlyOnceWith({
      season: 2028,
      day: null,
      final: false,
      write: false,
    });
  });
});

describe("--release", () => {
  const draft = (overrides: Partial<SnapshotInfo> = {}) =>
    snapshot({ id: HELD_ID, asOf: "2027-01-03", status: "draft", publishedAt: null, ...overrides });
  const releases = () =>
    world.season.release.mockImplementationOnce(async ({ snapshot: id }) => {
      world.calls.push("release");
      world.state.snapshots = world.state.snapshots.map((entry) =>
        entry.id === id ? { ...entry, status: "published" as const, isFinal: entry.asOf === "2027-03-14" } : entry,
      );
      return { code: 0, report: "REPORT released" };
    });

  it("publishes the draft and closes the issue, without a check-in", async () => {
    world.state.snapshots = [draft(), snapshot()];
    issueAbout("2027-01-03");
    releases();

    expect(await run({ release: HELD_ID })).toBe(0);

    expect(world.season.release).toHaveBeenCalledWith({ snapshot: HELD_ID, final: false, write: true });
    expect(world.calls).toEqual(["release", "findOpenIssue", "comment", "closeIssue"]);
    expect(world.output()).toContain("REPORT released");
  });

  it("makes Selection Sunday's draft the final one", async () => {
    world.state.now = "2027-03-17T11:17:00.000Z";
    world.state.snapshots = [draft({ asOf: "2027-03-14" })];
    releases();

    await run({ release: HELD_ID });

    expect(world.season.release).toHaveBeenCalledWith({ snapshot: HELD_ID, final: true, write: true });
  });

  it("makes a draft of a day after Selection Sunday the final one too", async () => {
    world.state.now = "2027-03-19T11:17:00.000Z";
    world.state.snapshots = [draft({ asOf: "2027-03-16" }), snapshot({ asOf: "2027-03-16" })];

    await run({ release: HELD_ID });

    expect(world.season.release).toHaveBeenCalledWith({ snapshot: HELD_ID, final: true, write: true });
  });

  it("leaves the issue open while a later day is due", async () => {
    world.state.now = "2027-01-12T11:17:00.000Z";
    world.state.snapshots = [draft()];
    issueAbout("2027-01-10");
    releases();

    expect(await run({ release: HELD_ID })).toBe(0);

    expect(world.state.issue).not.toBeNull();
    expect(world.comments).toEqual([]);
  });

  it("refuses an id from an old email, naming it, and leaves the issue alone", async () => {
    issueAbout("2027-01-03");

    expect(await run({ release: HELD_ID })).toBe(1);

    expect(world.output()).toContain(HELD_ID);
    expect(world.output()).toMatch(/issue/);
    expect(world.calls).toEqual([]);
  });

  it("returns 1 when stats:publish refuses, and leaves the issue alone", async () => {
    world.state.snapshots = [draft()];
    world.season.release.mockResolvedValueOnce({ code: 1, report: "Failed: the live snapshot is later" });

    expect(await run({ release: HELD_ID })).toBe(1);

    expect(world.output()).toContain("the live snapshot is later");
    expect(world.calls).toEqual([]);
  });

  it("returns 1 when the season can't be opened", async () => {
    world.deps.openSeason.mockImplementation(() => {
      throw new Error(`rejected ${SECRET}`);
    });

    expect(await run({ release: HELD_ID })).toBe(1);

    expect(world.output()).toContain("rejected [redacted]");
  });

  it("without --write only shows what it would do", async () => {
    world.state.snapshots = [draft()];

    expect(await run({ release: HELD_ID, write: false })).toBe(0);

    expect(world.season.release).toHaveBeenCalledWith({ snapshot: HELD_ID, final: false, write: false });
    expect(world.calls).toEqual(["release"]);
  });

  it("returns 1 when the issue can't be closed", async () => {
    world.state.snapshots = [draft()];
    issueAbout("2027-01-03");
    releases();
    world.github.closeIssue.mockRejectedValueOnce(new Error("Failed to close issue 7: 503"));

    expect(await run({ release: HELD_ID })).toBe(1);

    expect(world.output()).toContain("Failed to close issue 7: 503");
  });
});

describe("the admin to-do issue", () => {
  const newSchool = () => void (world.state.schools = [DUKE, LE_MOYNE]);
  const todoCalls = () => world.calls.filter((call) => /Todo/.test(call));

  it("is created once, and left alone while nothing changes", async () => {
    world.state.todo = null;
    newSchool();

    expect(await run()).toBe(0);
    expect(todoCalls()).toEqual(["findTodo", "createTodo"]);
    expect(world.state.todo).toEqual(todoFor([DUKE, LE_MOYNE], new Set(["duke"])));

    world.calls.length = 0;
    world.state.now = "2027-01-06T11:17:00.000Z";
    expect(await run()).toBe(0);
    expect(todoCalls()).toEqual(["findTodo"]);
  });

  it("gets a new school without a logo, with one comment, before the check-in", async () => {
    newSchool();

    expect(await run()).toBe(0);

    expect(world.calls.slice(-4)).toEqual(["findTodo", "updateTodo", "commentTodo", "checkIn"]);
    expect(world.state.todo?.body).toContain("- [ ] Le Moyne: `public/team-logos/le-moyne.png`");
    expect(world.todoComments).toEqual([expect.stringContaining("Le Moyne")]);
  });

  it("is reopened for one before it is changed", async () => {
    newSchool();
    world.state.todo!.open = false;

    await run();

    expect(todoCalls()).toEqual(["findTodo", "reopenTodo", "updateTodo", "commentTodo"]);
  });

  it("isn't touched when its markers are broken: the log says so and the run stays green", async () => {
    newSchool();
    world.state.todo!.body = "my own text";

    expect(await run()).toBe(0);

    expect(todoCalls()).toEqual(["findTodo"]);
    expect(world.output()).toMatch(/to-do issue 9.*marker/);
  });

  it.each<[string, () => void]>([
    ["read", () => world.github.findTodo.mockRejectedValueOnce(new Error("GitHub is down"))],
    [
      "written",
      () => {
        newSchool();
        world.github.updateIssue.mockRejectedValueOnce(new Error("GitHub is down"));
      },
    ],
  ])("ends the run red when it can't be %s, after publishing and checking in", async (_case, change) => {
    change();

    expect(await run()).toBe(1);

    expect(world.output()).toContain("Published the stats of 2027-01-03.");
    expect(world.output()).toContain("GitHub is down");
    expect(world.deps.checkIn).toHaveBeenCalledOnce();
  });

  it("is kept also when the problem issue can't be read", async () => {
    world.github.findOpenIssue.mockRejectedValueOnce(new Error("503"));

    expect(await run()).toBe(1);

    expect(todoCalls()).toEqual(["findTodo"]);
  });

  it("is skipped when the database is down, which the problem issue reports", async () => {
    world.season.snapshotsOf.mockRejectedValue(new Error("it broke"));

    expect(await run()).toBe(0);

    expect(todoCalls()).toEqual([]);
    expect(world.season.schools).not.toHaveBeenCalled();
    expect(readIssueKey(world.state.issue?.body ?? "")).toBe("setup");
  });

  it("isn't read without --write, which prints the missing logos", async () => {
    await run({ write: false });
    expect(world.output()).toContain("Every school has its logo.");

    newSchool();
    world.state.schools.push({ slug: "yale", name: "Yale" });
    expect(await run({ write: false })).toBe(0);

    expect(world.output()).toContain("Schools without a logo: Le Moyne, Yale");
    expect(todoCalls()).toEqual([]);
  });

  it("isn't part of a release", async () => {
    world.state.snapshots = [snapshot({ id: HELD_ID, asOf: "2027-01-03", status: "draft", publishedAt: null })];

    await run({ release: HELD_ID });

    expect(todoCalls()).toEqual([]);
    expect(world.season.schools).not.toHaveBeenCalled();
  });

  it("never shows a secret, and doesn't change every morning because of one", async () => {
    world.state.schools = [DUKE, { slug: "leak", name: `Leak ${SECRET}` }];

    await run();

    expect(world.state.todo?.body).toContain("Leak [redacted]");
    for (const text of [world.state.todo?.body, ...world.todoComments]) expect(text).not.toContain(SECRET);

    world.calls.length = 0;
    await run();
    expect(todoCalls()).toEqual(["findTodo"]);
  });
});

describe("when GitHub or Sentry fails", () => {
  it("still publishes when the issue can't be read, but ends red without a check-in", async () => {
    world.github.findOpenIssue.mockRejectedValueOnce(new Error("Failed to read the open issue: 503"));

    expect(await run()).toBe(1);

    expect(world.season.refresh).toHaveBeenCalledOnce();
    expect(world.output()).toContain("Published the stats of 2027-01-03.");
    expect(world.output()).toContain("Failed to read the open issue: 503");
    expect(world.deps.checkIn).not.toHaveBeenCalled();
    // It could be a second one.
    expect(world.github.openIssue).not.toHaveBeenCalled();
  });

  it("ends red without a check-in when the issue can't be written", async () => {
    world.season.refresh.mockResolvedValueOnce(stopped());
    world.github.openIssue.mockRejectedValueOnce(new Error("Failed to open an issue: 403"));

    expect(await run()).toBe(1);

    expect(world.output()).toContain("Failed to open an issue: 403");
    expect(world.deps.checkIn).not.toHaveBeenCalled();
  });

  it("only mentions a schedule that couldn't be kept on and a check-in that failed", async () => {
    world.github.keepScheduleOn.mockRejectedValueOnce(new Error("Failed to keep the schedule switched on: 403"));
    world.deps.checkIn.mockResolvedValueOnce("SENTRY_DSN is not set");

    expect(await run()).toBe(0);

    expect(world.output()).toContain("Failed to keep the schedule switched on: 403");
    expect(world.output()).toContain("SENTRY_DSN is not set");
  });
});

it("removes secrets from what it prints and from the issue", async () => {
  world.season.refresh.mockResolvedValueOnce(stopped(`bad key ${SECRET} in url?k=${SECRET}`));

  await run();

  for (const text of [world.output(), world.state.issue?.body]) {
    expect(text).toContain("bad key [redacted] in url?k=[redacted]");
    expect(text).not.toContain(SECRET);
  }
});

it("removes a secret that the length limit would cut in two", async () => {
  world.season.refresh.mockResolvedValueOnce(stopped(`${SECRET} `.repeat(10_000)));

  await run();

  expect(world.state.issue?.body).not.toContain("abc12");
});

describe("a season, morning by morning", () => {
  it("publishes every week once, ends with one final and bothers the owner twice", async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    world.state.snapshots = [];
    const failures = new Map([
      ["2027-01-10", 3],
      ["2027-03-14", 2],
    ]);
    world.season.refresh.mockImplementation(async ({ season, day, final }) => {
      const asOf = String(day);
      const left = failures.get(asOf) ?? 0;
      failures.set(asOf, left - 1);
      const id = `${asOf} try ${left}`;
      const drafts = world.state.snapshots.filter((entry) => entry.asOf !== asOf);
      world.state.snapshots = [
        ...drafts,
        snapshot({ id, year: season, asOf, status: left > 0 ? "draft" : "published", isFinal: final && left <= 0 }),
      ];
      return left > 0 ? held(id) : published(id);
    });

    const DROPPED = "2027-01-18";
    for (let time = Date.parse("2027-01-01T11:17:00Z"); time <= Date.parse("2027-03-31T11:17:00Z"); time += DAY_MS) {
      world.state.now = new Date(time).toISOString();
      if (!world.state.now.startsWith(DROPPED)) expect(await run()).toBe(0);
    }

    const sundays = Array.from({ length: 11 }, (_, week) =>
      new Date(Date.parse("2027-01-03") + week * 7 * DAY_MS).toISOString().slice(0, 10),
    );
    expect(sundays.at(-1)).toBe("2027-03-14");
    expect(world.state.snapshots.map(({ asOf, status }) => `${asOf} ${status}`)).toEqual(
      ["2026-12-31", ...sundays].map((day) => `${day} published`),
    );
    expect(world.state.snapshots.filter(({ isFinal }) => isFinal).map(({ asOf }) => asOf)).toEqual(["2027-03-14"]);
    expect(world.season.refresh).toHaveBeenCalledTimes(12 + 5);

    // Never two at once: each is closed before the next opens.
    expect(world.calls.filter((call) => /^(open|close)Issue$/.test(call))).toEqual([
      "openIssue",
      "closeIssue",
      "openIssue",
      "closeIssue",
    ]);
    expect(world.comments).toEqual([
      "Published the stats of 2027-01-10.",
      expect.stringContaining("Published the stats of 2027-03-14"),
    ]);
  });
});

describe("createSeason", () => {
  type SeasonDeps = Parameters<typeof createSeason>[0];
  const SCHOOLS = [{ slug: "yale", name: "Yale" }];
  const open = (snapshots: SnapshotInfo[], yearExists = true) => {
    const publish = vi.fn(async () => {});
    const season = createSeason({
      registry: {
        getYear: async (year: number) => (yearExists ? { id: `y${year}`, year } : null),
        getLatestSchools: async () => SCHOOLS,
      },
      snapshots: {
        listSnapshots: async () => snapshots,
        getSnapshot: async (id: string) => snapshots.find((entry) => entry.id === id) ?? null,
        publish,
      },
      target: { mode: "hosted", url: "https://ref.supabase.co", serviceKey: "k", projectRef: "ref" },
      // cast: only what these calls use
    } as unknown as SeasonDeps);
    return { season, publish };
  };

  it("has no snapshots without a years row", async () => {
    expect(await open([snapshot()], false).season.snapshotsOf(2027)).toEqual([]);
    expect(await open([snapshot()]).season.snapshotsOf(2027)).toHaveLength(1);
  });

  it("reads the latest season's schools", async () => {
    expect(await open([]).season.schools()).toEqual(SCHOOLS);
  });

  it("releases through stats:publish and returns its report", async () => {
    const draft = snapshot({ id: HELD_ID, asOf: "2027-01-03", status: "draft", publishedAt: null });
    const { season, publish } = open([draft]);

    const { code, report } = await season.release({ snapshot: HELD_ID, final: false, write: true });

    expect(code).toBe(0);
    expect(publish).toHaveBeenCalledExactlyOnceWith(HELD_ID, false);
    expect(report).toContain(`Published snapshot ${HELD_ID}`);
    expect((await open([snapshot({ id: HELD_ID })]).season.release({ snapshot: HELD_ID, final: false, write: true })).code).toBe(1);
  });
});
