// @vitest-environment node
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncSeasonTeamsPayload, SyncSeasonTeamsResult } from "@/models/teamRegistry";
import { main, runSync, type SyncDeps } from "@/pipeline/cli/syncTeams";
import type { SyncOptions } from "@/pipeline/cli/target";
import { loadColourOverrides, loadLinkFile, loadLogoFile, placeholderLogos, planSeason } from "@/pipeline/registry";
import type { RegistryTeam } from "@/pipeline/registry";
import { CbbdError, createCbbdClient, type CbbdClient } from "@/pipeline/sources/cbbd";
import { buildRegistryConferences, buildRegistryPrograms, buildRegistryTeams } from "@/tests/factories";
import cbbdConferences from "@/tests/fixtures/cbbd/conferences.json";
import infoFixture from "@/tests/fixtures/cbbd/info.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";
import teams2027 from "@/tests/fixtures/cbbd/teams-2027.json";

vi.mock("node:child_process", () => ({ execSync: vi.fn() }));
vi.mock("dotenv", () => ({ config: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("@/pipeline/sources/cbbd", async (importOriginal) => {
  const cbbd = await importOriginal<typeof import("@/pipeline/sources/cbbd")>();
  return { ...cbbd, createCbbdClient: vi.fn(cbbd.createCbbdClient) };
});

const linkFile = loadLinkFile();
const colourOverrides = loadColourOverrides();
const logoFile = loadLogoFile();
const logos = { logoFile, placeholderLogos: placeholderLogos(logoFile) };

function options(overrides: Partial<SyncOptions> = {}): SyncOptions {
  return { season: 2027, local: false, write: false, refresh: false, confirmProject: null, ...overrides };
}

/** Our registry in memory: 2026 is played and frozen, 2027 open and empty. A sync changes it as the database would. */
function fakeRepository() {
  let conferences = buildRegistryConferences();
  let programs = buildRegistryPrograms();
  const teams = new Map<string, RegistryTeam[]>([
    ["y2026", buildRegistryTeams()],
    ["y2027", []],
  ]);
  const previous = {
    logos: new Map(buildRegistryTeams().map((team) => [team.program_id!, team.team_logo!])),
    conferences: new Map(buildRegistryTeams().map((team) => [team.program_id!, team.conference_id!.slice(11)])),
  };

  function apply(payload: SyncSeasonTeamsPayload): SyncSeasonTeamsResult {
    const conferenceIds = new Map(payload.conference_links.map((l) => [l.conference_id, l.cbbd_conference_id]));
    conferences = conferences.map((c) => ({ ...c, cbbd_conference_id: conferenceIds.get(c.id) ?? c.cbbd_conference_id }));
    const teamIds = new Map(payload.program_links.map((l) => [l.program_id, l.cbbd_team_id]));
    const names = new Map(payload.program_names.map((entry) => [entry.program_id, entry.name]));
    programs = [
      ...programs.map((p) => ({ ...p, cbbd_team_id: teamIds.get(p.id) ?? p.cbbd_team_id, name: names.get(p.id) ?? p.name })),
      ...payload.new_programs.map(({ name, cbbd_team_id }) => {
        const slug = name.toLowerCase().replaceAll(" ", "-");
        return { id: `program-${slug}`, slug, name, cbbd_team_id };
      }),
    ];
    const rows = new Map(teams.get(`y${payload.year}`)!.map((team) => [team.program_id, team]));
    const before = rows.size;
    for (const { program_id, cbbd_team_id, ...details } of payload.teams) {
      const id = program_id ?? programs.find((program) => program.cbbd_team_id === cbbd_team_id)!.id;
      rows.set(id, { id: `team-${id}`, program_id: id, ...details });
    }
    teams.set(`y${payload.year}`, [...rows.values()]);
    return {
      conferences_linked: payload.conference_links.length,
      programs_linked: payload.program_links.length,
      programs_created: payload.new_programs.length,
      programs_renamed: payload.program_names.length,
      teams_inserted: rows.size - before,
      teams_updated: payload.teams.length - (rows.size - before),
    };
  }

  return {
    getYear: vi.fn<SyncDeps["repository"]["getYear"]>(async (year) => ({ id: `y${year}`, year })),
    hasPublishedSnapshot: vi.fn(async (yearId: string) => yearId === "y2026"),
    getPrograms: vi.fn(async () => programs),
    getConferences: vi.fn(async () => conferences),
    getTeams: vi.fn(async (yearId: string) => teams.get(yearId)!),
    getPreviousSeason: vi.fn(async () => previous),
    syncSeasonTeams: vi.fn(async (payload: SyncSeasonTeamsPayload) => apply(payload)),
  };
}

/** CBBD over the recorded fixtures. Like the real client, it refuses a fetch that wasn't reserved. */
function fakeClient() {
  const reserved = new Set<string>();
  let billable = 0;
  const spend = (key: string) => {
    if (!reserved.delete(key)) throw new CbbdError(`${key} not reserved`, null);
    billable++;
  };
  return {
    info: vi.fn<CbbdClient["info"]>(async () => ({ ...infoFixture, remainingCalls: 998 })),
    reserve: vi.fn<CbbdClient["reserve"]>(async (requests) => {
      for (const request of requests) reserved.add(request.endpoint === "teams" ? `teams ${request.season}` : request.endpoint);
      return { uncached: requests.length, remainingCalls: 1000 };
    }),
    teams: vi.fn<CbbdClient["teams"]>(async (season) => {
      spend(`teams ${season}`);
      return season === 2026 ? teams2026 : teams2027;
    }),
    conferences: vi.fn<CbbdClient["conferences"]>(async () => {
      spend("conferences");
      return cbbdConferences;
    }),
    billableCalls: () => billable,
  };
}

function setup() {
  const repository = fakeRepository();
  const client = fakeClient();
  const printed: string[] = [];
  const deps: SyncDeps = { repository, client, linkFile, colourOverrides, ...logos, print: (text) => void printed.push(text) };
  return { repository, client, deps, output: () => printed.join("\n") };
}

describe("runSync", () => {
  it("only reports in a dry run", async () => {
    const { repository, client, deps, output } = setup();

    expect(await runSync(options(), deps)).toBe(0);

    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
    expect(client.reserve).toHaveBeenCalledExactlyOnceWith([
      { endpoint: "teams", season: 2027 },
      { endpoint: "conferences" },
    ]);
    expect(output()).toContain("# Team sync 2027 (open, dry run)");
    expect(output()).toContain("365 teams added");
    expect(output()).toContain("- North Texas: #00853e, #ffffff");
    expect(output()).toContain("- Charlotte: #005035, #a49665");
    expect(output()).toContain("used this run: 2, left this month: 998");
    expect(output()).not.toContain("## Written");
    expect(output()).not.toContain("went through");
  });

  it("writes the planned payload once", async () => {
    const { repository, deps, output } = setup();
    const { logos: latestLogos, conferences } = await repository.getPreviousSeason();
    const { payload } = planSeason({
      season: 2027,
      yearExists: true,
      frozen: false,
      programs: buildRegistryPrograms(),
      conferences: buildRegistryConferences(),
      teams: [],
      latestLogos,
      previousConferences: conferences,
      cbbdTeams: teams2027,
      cbbdConferences,
      linkFile,
      colourOverrides,
      ...logos,
    });

    expect(await runSync(options({ write: true }), deps)).toBe(0);

    expect(repository.syncSeasonTeams).toHaveBeenCalledExactlyOnceWith(payload);
    expect(output()).toContain("# Team sync 2027 (open, written)");
    expect(output()).toContain("## Written");
    expect(output()).toContain("Teams inserted: 365");
  });

  it("doesn't call the database when a second write has nothing to change", async () => {
    const { repository, deps } = setup();
    await runSync(options({ write: true }), deps);
    repository.syncSeasonTeams.mockClear();
    const print = vi.fn<SyncDeps["print"]>();

    expect(await runSync(options({ write: true }), { ...deps, print })).toBe(0);

    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
    expect(print).toHaveBeenCalledOnce();
    const [report] = print.mock.calls[0];
    expect(report).toContain("# Team sync 2027 (open, nothing to write)");
    expect(report).toContain("Planned changes: none.");
    expect(report).not.toContain("written");
  });

  it("says a write went through before it looks up the calls left", async () => {
    const { client, deps, output } = setup();
    let before = "";
    client.info.mockImplementation(async () => {
      before = output();
      return infoFixture;
    });

    expect(await runSync(options({ write: true }), deps)).toBe(0);

    expect(before).toBe("The write to 2027 went through. The report follows.\n");
    expect(output().startsWith(`${before}\n# Team sync 2027 (open, written)`)).toBe(true);
  });

  it("writes only links for a season with a published snapshot", async () => {
    const { repository, deps, output } = setup();

    expect(await runSync(options({ season: 2026, write: true }), deps)).toBe(0);

    const [payload] = repository.syncSeasonTeams.mock.calls[0];
    expect(payload).toMatchObject({ year: 2026, new_programs: [], program_names: [], teams: [] });
    expect(payload.program_links).toHaveLength(363);
    expect(output()).toContain("# Team sync 2026 (frozen, written)");
  });

  it.each(["program_names", "new_programs", "teams", "program_links", "conference_links"] as const)(
    "still writes when only %s has entries",
    async (list) => {
      const { repository, deps } = setup();
      await runSync(options({ write: true }), deps);
      repository.syncSeasonTeams.mockClear();
      const [programs, conferences, teams] = [
        await repository.getPrograms(),
        await repository.getConferences(),
        await repository.getTeams("y2027"),
      ];
      const duke = programs.find((program) => program.slug === "duke")!;
      if (list === "program_names") {
        repository.getPrograms.mockResolvedValue(programs.map((p) => (p === duke ? { ...p, name: "Old Duke" } : p)));
      } else if (list === "program_links") {
        repository.getPrograms.mockResolvedValue(programs.map((p) => (p === duke ? { ...p, cbbd_team_id: null } : p)));
      } else if (list === "conference_links") {
        repository.getConferences.mockResolvedValue(
          conferences.map((c) => (c.key === "acc" ? { ...c, cbbd_conference_id: null } : c)),
        );
      } else if (list === "teams") {
        repository.getTeams.mockResolvedValue(teams.filter((team) => team.program_id !== duke.id));
      } else {
        // A new program always comes with its team.
        repository.getPrograms.mockResolvedValue(programs.filter((p) => p.slug !== "le-moyne"));
        repository.getTeams.mockResolvedValue(teams.filter((team) => team.program_id !== "program-le-moyne"));
      }

      expect(await runSync(options({ write: true }), deps)).toBe(0);

      expect(repository.syncSeasonTeams).toHaveBeenCalledOnce();
      expect(repository.syncSeasonTeams.mock.calls[0][0][list]).toHaveLength(1);
    },
  );

  it("previews a season with no years row", async () => {
    const { repository, deps, output } = setup();
    repository.getYear.mockResolvedValue(null);

    expect(await runSync(options(), deps)).toBe(0);

    expect(output()).toContain("no years row yet, dry run");
    expect(output()).toContain("365 teams added");
    expect(output()).not.toContain("refused");
  });

  it("refuses to write a season with no years row, after the report", async () => {
    const { repository, deps, output } = setup();
    repository.getYear.mockResolvedValue(null);

    expect(await runSync(options({ write: true }), deps)).toBe(1);

    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
    expect(output()).toContain("no years row yet, dry run");
    expect(output()).toMatch(/refused: no years row for 2027$/);
  });

  it("stops at the budget guard", async () => {
    const { repository, client, deps, output } = setup();
    client.reserve.mockRejectedValue(new CbbdError("CBBD budget guard: 201 calls remaining", null));

    expect(await runSync(options({ write: true }), deps)).toBe(1);

    expect(output()).toBe("Failed: CBBD budget guard: 201 calls remaining");
    expect(client.teams).not.toHaveBeenCalled();
    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
  });

  it("stops on a registry error", async () => {
    const { repository, deps, output } = setup();
    repository.getConferences.mockResolvedValue(buildRegistryConferences().filter(({ key }) => key !== "acc"));

    expect(await runSync(options({ write: true }), deps)).toBe(1);

    expect(output()).toBe('Failed: link file: "acc" is not one of our conference keys');
    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
  });

  it("spends no CBBD call when a database read fails", async () => {
    const { repository, client, deps, output } = setup();
    repository.getTeams.mockRejectedValue(new Error("Failed to read rows: boom"));

    expect(await runSync(options({ write: true }), deps)).toBe(1);

    expect(output()).toBe("Failed: Failed to read rows: boom");
    expect(client.reserve).not.toHaveBeenCalled();
    expect(repository.syncSeasonTeams).not.toHaveBeenCalled();
  });

  it("fails with the database's own refusal", async () => {
    const { repository, deps, output } = setup();
    repository.syncSeasonTeams.mockRejectedValue(new Error("Failed to sync season teams: year 2027 has a published snapshot"));

    expect(await runSync(options({ write: true }), deps)).toBe(1);

    expect(output()).toBe("Failed: Failed to sync season teams: year 2027 has a published snapshot");
  });

  it("reports a finished write as written when the quota lookup fails", async () => {
    const { client, deps, output } = setup();
    client.info.mockRejectedValue(new CbbdError("Failed to fetch CBBD info (network): down", null));

    expect(await runSync(options({ write: true }), deps)).toBe(0);

    expect(output()).toContain("## Written");
    expect(output()).toContain("used this run: 2, left this month: unknown");
    expect(output()).not.toContain("Failed");
  });
});

describe("main", () => {
  const HOSTED = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghij.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "hosted-key",
    CBBD_API_KEY: "cbbd-key",
  };
  const fetchMock = vi.fn();
  let log: ReturnType<typeof vi.spyOn>;

  const output = () => log.mock.calls.map((args: unknown[]) => args.join(" ")).join("\n");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    for (const [name, value] of Object.entries(HOSTED)) vi.stubEnv(name, value);
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    // The first database read fails, so a run that gets this far stops before CBBD.
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: null, error: { message: "no database in tests" } }),
    };
    query.select = query.eq = () => query;
    // cast: only the chain of getYear is faked
    vi.mocked(createClient).mockReturnValue({ from: () => query } as unknown as ReturnType<typeof createClient>);
  });

  afterEach(() => {
    expect(fetchMock).not.toHaveBeenCalled();
    expect(output()).not.toContain("cbbd-key");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    log.mockRestore();
  });

  it("loads .env, then .env.local over it", async () => {
    await main(["--season", "2027"]);

    expect(vi.mocked(config).mock.calls).toEqual([
      [{ path: ".env", quiet: true }],
      [{ path: ".env.local", override: true, quiet: true }],
    ]);
  });

  it("fails with the usage on bad arguments", async () => {
    expect(await main([])).toBe(1);

    expect(output()).toContain("Failed: --season is required\nusage: npm run stats:sync-teams");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("needs CBBD_API_KEY before anything else runs", async () => {
    vi.stubEnv("CBBD_API_KEY", undefined);

    expect(await main(["--season", "2027", "--local"])).toBe(1);

    expect(output()).toContain("CBBD_API_KEY is not set (add it to .env.local)");
    expect(execSync).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("uses the hosted credentials by default", async () => {
    expect(await main(["--season", "2027"])).toBe(1);

    expect(createClient).toHaveBeenCalledExactlyOnceWith(HOSTED.NEXT_PUBLIC_SUPABASE_URL, "hosted-key", expect.anything());
    expect(execSync).not.toHaveBeenCalled();
    expect(output()).toContain("abcdefghij.supabase.co");
  });

  it("refuses an unconfirmed hosted write", async () => {
    expect(await main(["--season", "2027", "--write"])).toBe(1);

    expect(output()).toContain("--confirm-project abcdefghij");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("uses only the local stack's credentials with --local", async () => {
    vi.mocked(execSync).mockReturnValue('API_URL="http://127.0.0.1:54321"\nSERVICE_ROLE_KEY="local-key"\n');

    expect(await main(["--season", "2027", "--local", "--write"])).toBe(1);

    // Called once: the repository uses this client instead of building its own hosted one.
    expect(createClient).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:54321", "local-key", expect.anything());
    // No env option: the command inherits SUPABASE_WORKDIR.
    expect(vi.mocked(execSync).mock.calls[0][0]).toBe("npx supabase status -o env");
    expect(vi.mocked(execSync).mock.calls[0][1]).not.toHaveProperty("env");
    expect(output()).toBe("target: 127.0.0.1:54321 (local)\n\nFailed: Failed to fetch year: no database in tests");
  });

  it.each([
    ["the day's cache", [], false],
    ["fresh responses with --refresh", ["--refresh"], true],
  ])("asks CBBD for %s", async (_case, flags, refresh) => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

    await main(["--season", "2027", ...flags]);

    expect(createCbbdClient).toHaveBeenCalledExactlyOnceWith({
      apiKey: "cbbd-key",
      cacheDir: ".cache/cbbd",
      refresh,
      warn: expect.any(Function),
    });
    vi.mocked(createCbbdClient).mock.calls[0][0].warn?.("not saved");
    expect(warned).toHaveBeenCalledExactlyOnceWith("not saved");
    warned.mockRestore();
  });

  it("never falls back to the hosted project when the local stack is down", async () => {
    vi.mocked(execSync).mockImplementation(() => {
      throw new Error("not running");
    });

    expect(await main(["--season", "2027", "--local"])).toBe(1);

    expect(output()).toContain("npx supabase start");
    expect(createClient).not.toHaveBeenCalled();
  });
});
