import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TeamRegistryRepository } from "@/infrastructure/db/TeamRegistryRepository";
import type { SyncSeasonTeamsPayload } from "@/models/teamRegistry";
import type { Database } from "@/types/database";

type Result = { data: unknown; error: { message: string } | null; status?: number };

const BOOM: Result = { data: null, error: { message: "boom" } };
const rows = (data: unknown): Result => ({ data, error: null });

/** A chainable query: every builder method returns itself; awaiting it, in any way, takes the next result. */
function query(results: Result[]) {
  const next = async () => {
    const result = results.shift();
    if (!result) throw new Error("no more results");
    return result;
  };
  const q: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ["select", "eq", "lt", "in", "order", "limit", "upsert"]) q[method] = vi.fn(() => q);
  q.maybeSingle = vi.fn(next);
  q.range = vi.fn(next);
  return Object.assign(q, {
    then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => next().then(resolve, reject),
  });
}

/** A repository whose tables answer with the given results, in order. */
function setup(tables: Record<string, Result[]>) {
  const queries = Object.fromEntries(Object.entries(tables).map(([table, results]) => [table, query(results)]));
  const from = vi.fn((table: string) => queries[table]);
  // cast: only from() and its query chain are faked
  const repository = new TeamRegistryRepository({ from } as unknown as SupabaseClient<Database>);
  return { repository, queries, from };
}

describe("TeamRegistryRepository.getYear", () => {
  it("reads the year's row", async () => {
    const { repository, queries } = setup({ years: [rows({ id: "y1", year: 2027 })] });

    expect(await repository.getYear(2027)).toEqual({ id: "y1", year: 2027 });
    expect(queries.years.eq).toHaveBeenCalledWith("year", 2027);
  });

  it("returns null with no row", async () => {
    expect(await setup({ years: [rows(null)] }).repository.getYear(2027)).toBeNull();
  });

  it("throws on error", async () => {
    await expect(setup({ years: [BOOM] }).repository.getYear(2027)).rejects.toThrow("Failed to fetch year: boom");
  });
});

describe("TeamRegistryRepository.hasPublishedSnapshot", () => {
  it("is true with a published snapshot of the year", async () => {
    const { repository, queries } = setup({ team_stat_snapshots: [rows([{ id: "s1" }])] });

    expect(await repository.hasPublishedSnapshot("y1")).toBe(true);
    expect(queries.team_stat_snapshots.eq).toHaveBeenCalledWith("year_id", "y1");
    expect(queries.team_stat_snapshots.eq).toHaveBeenCalledWith("status", "published");
  });

  it("is false with none", async () => {
    expect(await setup({ team_stat_snapshots: [rows([])] }).repository.hasPublishedSnapshot("y1")).toBe(false);
  });

  it("throws on error, so a failed read never looks like an open season", async () => {
    await expect(setup({ team_stat_snapshots: [BOOM] }).repository.hasPublishedSnapshot("y1")).rejects.toThrow(
      "Failed to fetch published snapshots: boom",
    );
  });
});

describe("TeamRegistryRepository lists", () => {
  it("reads every page of programs, ordered by id", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}` }));
    const { repository, queries } = setup({ programs: [rows(full), rows([{ id: "last" }])] });

    const programs = await repository.getPrograms();

    expect(programs).toHaveLength(1001);
    expect(queries.programs.select).toHaveBeenCalledWith("id, slug, name, cbbd_team_id");
    expect(queries.programs.order).toHaveBeenCalledWith("id");
    expect(queries.programs.range).toHaveBeenNthCalledWith(2, 1000, 1999);
  });

  it("reads the conferences", async () => {
    const acc = { id: "c1", key: "acc", conference: "ACC", cbbd_conference_id: 2 };
    const { repository, queries } = setup({ conferences: [rows([acc])] });

    expect(await repository.getConferences()).toEqual([acc]);
    expect(queries.conferences.select).toHaveBeenCalledWith("id, key, conference, cbbd_conference_id");
  });

  it("reads every page of the year's teams, ordered by id", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ id: `t${i}` }));
    const { repository, queries } = setup({ teams: [rows(full), rows([{ id: "last" }])] });

    expect(await repository.getTeams("y1")).toHaveLength(1001);
    expect(queries.teams.select).toHaveBeenCalledWith(
      "id, program_id, name, mascot, primary_color, secondary_color, conference_id, team_logo",
    );
    expect(queries.teams.eq).toHaveBeenCalledWith("year_id", "y1");
    expect(queries.teams.order).toHaveBeenCalledWith("id");
  });

  it("throws on error", async () => {
    await expect(setup({ programs: [BOOM] }).repository.getPrograms()).rejects.toThrow("Failed to read rows: boom");
    await expect(setup({ conferences: [BOOM] }).repository.getConferences()).rejects.toThrow(
      "Failed to fetch conferences: boom",
    );
    await expect(setup({ teams: [BOOM] }).repository.getTeams("y1")).rejects.toThrow("Failed to read rows: boom");
  });
});

describe("TeamRegistryRepository.getPreviousConferences", () => {
  const team = (program_id: string | null, key: string | null) => ({
    program_id,
    conferences: key === null ? null : { key },
  });

  it("takes each program's conference from the latest earlier year", async () => {
    const { repository, queries } = setup({
      years: [rows({ id: "y2026" })],
      teams: [rows([team("ucla", "bigTen"), team("independent", null), team(null, "acc")])],
    });

    expect(await repository.getPreviousConferences(2027)).toEqual(new Map([["ucla", "bigTen"]]));
    expect(queries.years.lt).toHaveBeenCalledWith("year", 2027);
    expect(queries.years.order).toHaveBeenCalledWith("year", { ascending: false });
    expect(queries.years.limit).toHaveBeenCalledWith(1);
    expect(queries.teams.eq).toHaveBeenCalledWith("year_id", "y2026");
    expect(queries.teams.order).toHaveBeenCalledWith("id");
  });

  it("reads every page of teams", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => team(`p${i}`, "acc"));
    const { repository } = setup({ years: [rows({ id: "y2026" })], teams: [rows(full), rows([team("duke", "acc")])] });

    expect((await repository.getPreviousConferences(2027)).size).toBe(1001);
  });

  it("is empty with no earlier year, without reading teams", async () => {
    const { repository, from } = setup({ years: [rows(null)] });

    expect(await repository.getPreviousConferences(2023)).toEqual(new Map());
    expect(from).not.toHaveBeenCalledWith("teams");
  });

  it("throws on error", async () => {
    await expect(setup({ years: [BOOM] }).repository.getPreviousConferences(2027)).rejects.toThrow(
      "Failed to fetch the previous year: boom",
    );
    await expect(
      setup({ years: [rows({ id: "y2026" })], teams: [BOOM] }).repository.getPreviousConferences(2027),
    ).rejects.toThrow("Failed to read rows: boom");
  });
});

describe("TeamRegistryRepository.ensureSeason", () => {
  const RULES = { description: "Points per round", version: "1.0.0" };
  const YEAR = rows({ id: "y1", year: 2027 });
  const NONE = rows(null);
  const DONE = rows(null);
  const ensure = (years: Result[], tournament_scoring_rules: Result[]) => {
    const { repository, queries } = setup({ years, tournament_scoring_rules });
    return { result: repository.ensureSeason(2027, RULES), queries };
  };

  it("adds the year and its rules when neither is there", async () => {
    const { result, queries } = ensure([NONE, DONE, YEAR], [NONE, DONE]);

    expect(await result).toEqual({ id: "y1", created: true });
    expect(queries.years.upsert).toHaveBeenCalledExactlyOnceWith(
      { year: 2027 },
      { onConflict: "year", ignoreDuplicates: true },
    );
    expect(queries.tournament_scoring_rules.eq).toHaveBeenCalledWith("year_id", "y1");
    expect(queries.tournament_scoring_rules.upsert).toHaveBeenCalledExactlyOnceWith(
      { year_id: "y1", ...RULES },
      { onConflict: "year_id", ignoreDuplicates: true },
    );
  });

  it("adds nothing when both are there", async () => {
    const { result, queries } = ensure([YEAR], [rows({ year_id: "y1" })]);

    expect(await result).toEqual({ id: "y1", created: false });
    expect(queries.years.upsert).not.toHaveBeenCalled();
    expect(queries.tournament_scoring_rules.upsert).not.toHaveBeenCalled();
  });

  it("adds only the rules after a run that died between the two", async () => {
    const { result, queries } = ensure([YEAR], [NONE, DONE]);

    expect(await result).toEqual({ id: "y1", created: true });
    expect(queries.years.upsert).not.toHaveBeenCalled();
    expect(queries.tournament_scoring_rules.upsert).toHaveBeenCalledOnce();
  });

  it("uses a year and rules that the cron job adds at the same moment", async () => {
    // The insert is ignored, and the read after it finds the other one's row.
    const { result } = ensure([NONE, DONE, rows({ id: "cron", year: 2027 })], [rows({ year_id: "cron" })]);

    expect(await result).toEqual({ id: "cron", created: true });
  });

  it.each<[string, Result[], Result[]]>([
    ["reading the year", [BOOM], []],
    ["adding the year", [NONE, BOOM], []],
    ["reading the new year", [NONE, DONE, BOOM], []],
    ["reading the rules", [YEAR], [BOOM]],
    ["adding the rules", [YEAR], [NONE, BOOM]],
  ])("throws when %s fails", async (_case, years, rules) => {
    await expect(ensure(years, rules).result).rejects.toThrow(/^Failed to create season 2027: .*boom$/);
  });

  it("throws when the year isn't there after adding it", async () => {
    await expect(ensure([NONE, DONE, NONE], []).result).rejects.toThrow(/^Failed to create season 2027: /);
  });
});

describe("TeamRegistryRepository.getLatestSchools", () => {
  const YEARS = rows([{ id: "y2027" }, { id: "y2026" }]);
  const team = (name: string, slug: string | null) => ({ name, programs: slug === null ? null : { slug } });

  it("gives the slug and name of the latest season's teams, by name", async () => {
    const { repository, queries } = setup({
      years: [YEARS],
      teams: [rows([team("Yale", "yale"), team("San José State", "san-jos-state"), team("Loose", null)])],
    });

    expect(await repository.getLatestSchools()).toEqual([
      { slug: "san-jos-state", name: "San José State" },
      { slug: "yale", name: "Yale" },
    ]);
    expect(queries.years.order).toHaveBeenCalledWith("year", { ascending: false });
    expect(queries.teams.eq).toHaveBeenCalledExactlyOnceWith("year_id", "y2027");
  });

  it("passes over a later season that has no teams yet", async () => {
    const { repository, queries } = setup({ years: [YEARS], teams: [rows([]), rows([team("Yale", "yale")])] });

    expect(await repository.getLatestSchools()).toEqual([{ slug: "yale", name: "Yale" }]);
    expect(queries.teams.eq).toHaveBeenLastCalledWith("year_id", "y2026");
  });

  it("is empty without any teams", async () => {
    expect(await setup({ years: [YEARS], teams: [rows([]), rows([])] }).repository.getLatestSchools()).toEqual([]);
  });

  it("reads every page", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => team(`School ${i}`, `school-${i}`));
    const { repository } = setup({ years: [YEARS], teams: [rows(full), rows([team("Yale", "yale")])] });

    expect(await repository.getLatestSchools()).toHaveLength(1001);
  });

  it.each<[string, Record<string, Result[]>]>([
    ["years", { years: [BOOM] }],
    ["teams", { years: [YEARS], teams: [BOOM] }],
  ])("throws when the %s can't be read", async (_table, tables) => {
    await expect(setup(tables).repository.getLatestSchools()).rejects.toThrow(
      /^Failed to fetch the latest schools: .*boom$/,
    );
  });
});

describe("TeamRegistryRepository.syncSeasonTeams", () => {
  const payload: SyncSeasonTeamsPayload = {
    year: 2027,
    conference_links: [],
    program_links: [{ program_id: "p1", cbbd_team_id: 7 }],
    new_programs: [],
    program_names: [],
    teams: [],
  };
  const counts = {
    conferences_linked: 0,
    programs_linked: 1,
    programs_created: 0,
    programs_renamed: 0,
    teams_inserted: 0,
    teams_updated: 0,
  };

  function withRpc(result: Result) {
    const rpc = vi.fn(async () => result);
    // cast: only rpc() is faked
    return { rpc, repository: new TeamRegistryRepository({ rpc } as unknown as SupabaseClient<Database>) };
  }

  it("calls sync_season_teams and returns its counts", async () => {
    const { rpc, repository } = withRpc(rows(counts));

    expect(await repository.syncSeasonTeams(payload)).toEqual(counts);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("sync_season_teams", { payload });
  });

  it("throws the database's refusal", async () => {
    const { repository } = withRpc({
      data: null,
      error: { message: "year 2026 has a published snapshot" },
      status: 400,
    });

    await expect(repository.syncSeasonTeams(payload)).rejects.toThrow(
      /^Failed to sync season teams: year 2026 has a published snapshot$/,
    );
  });

  it("says the write may have gone through when the connection is lost", async () => {
    // supabase-js answers a failed fetch with status 0.
    const { repository } = withRpc({ data: null, error: { message: "TypeError: fetch failed" }, status: 0 });

    await expect(repository.syncSeasonTeams(payload)).rejects.toThrow(
      "Failed to sync season teams: TypeError: fetch failed (the write may have gone through; do a dry run to check)",
    );
  });

  it.each([502, 503, 504])("says the write may have gone through when a gateway answers %i", async (status) => {
    const { repository } = withRpc({ data: null, error: { message: "upstream error" }, status });

    await expect(repository.syncSeasonTeams(payload)).rejects.toThrow(
      "Failed to sync season teams: upstream error (the write may have gone through; do a dry run to check)",
    );
  });

  it("rejects a result missing a count, saying the write went through", async () => {
    const { teams_updated: _, ...missing } = counts;

    await expect(withRpc(rows(missing)).repository.syncSeasonTeams(payload)).rejects.toThrow(
      /^Failed to read the sync result \(the write went through\): teams_updated: /,
    );
  });
});
