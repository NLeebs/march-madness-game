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
  for (const method of ["select", "eq", "lt", "in", "order", "limit"]) q[method] = vi.fn(() => q);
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

describe("TeamRegistryRepository.getPreviousSeason", () => {
  const years = rows([
    { id: "y2025", year: 2025 },
    { id: "y2026", year: 2026 },
  ]);
  const team = (year: number, program_id: string | null, team_logo: string | null, key: string | null) => ({
    year_id: `y${year}`,
    program_id,
    team_logo,
    conferences: key === null ? null : { key },
  });

  it("takes the latest logo a program has, from any earlier year, whatever order the rows come in", async () => {
    const { repository, queries } = setup({
      years: [years],
      teams: [
        rows([
          team(2026, "duke", "/duke-new.png", "acc"),
          team(2025, "duke", "/duke-old.png", "acc"),
          team(2026, "iowa", null, "bigTen"),
          team(2025, "iowa", "/iowa.png", "bigTen"),
          team(2026, "utah", null, "big12"),
        ]),
      ],
    });

    const { logos } = await repository.getPreviousSeason(2027);

    expect(logos).toEqual(
      new Map([
        ["duke", "/duke-new.png"],
        ["iowa", "/iowa.png"],
      ]),
    );
    expect(queries.years.lt).toHaveBeenCalledWith("year", 2027);
    expect(queries.teams.in).toHaveBeenCalledWith("year_id", ["y2025", "y2026"]);
    expect(queries.teams.order).toHaveBeenCalledWith("id");
  });

  it("takes conferences from the latest earlier year only", async () => {
    const { repository } = setup({
      years: [years],
      teams: [
        rows([
          team(2026, "ucla", null, "bigTen"),
          team(2025, "ucla", null, "pac12"),
          team(2025, "hartford", null, "americaEast"),
          team(2026, "independent", null, null),
          team(2026, null, "/loose.png", "acc"),
        ]),
      ],
    });

    expect((await repository.getPreviousSeason(2027)).conferences).toEqual(new Map([["ucla", "bigTen"]]));
  });

  it("reads every page of teams", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => team(2025, `p${i}`, "/x.png", "acc"));
    const { repository } = setup({
      years: [years],
      teams: [rows(full), rows([team(2026, "duke", "/duke.png", "acc")])],
    });

    const { logos, conferences } = await repository.getPreviousSeason(2027);

    expect(logos.size).toBe(1001);
    expect(conferences).toEqual(new Map([["duke", "acc"]]));
  });

  it("is empty with no earlier year, without reading teams", async () => {
    const { repository, from } = setup({ years: [rows([])] });

    expect(await repository.getPreviousSeason(2023)).toEqual({ logos: new Map(), conferences: new Map() });
    expect(from).not.toHaveBeenCalledWith("teams");
  });

  it("throws on error", async () => {
    await expect(setup({ years: [BOOM] }).repository.getPreviousSeason(2027)).rejects.toThrow("Failed to read rows: boom");
    await expect(setup({ years: [years], teams: [BOOM] }).repository.getPreviousSeason(2027)).rejects.toThrow(
      "Failed to read rows: boom",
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
