// @vitest-environment node
import { existsSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { ROUND_BY_NAME } from "@/infrastructure/db/roundNames";
import type { Target } from "@/pipeline/cli/target";
import { ensureLocalReference, loadLocalReference } from "@/pipeline/load";
import { loadLinkFile } from "@/pipeline/registry";
import { buildRegistryConferences, buildRegistryPrograms } from "@/tests/factories";
import type { Database } from "@/types/database";

const LOCAL: Target = { mode: "local", url: "http://127.0.0.1:54321", serviceKey: "k", projectRef: null };

type Row = Record<string, unknown>;

/** Tables in memory: reads page by page, and inserts give each row an id. */
function fakeDatabase(tables: Record<string, Row[]> = {}) {
  const inserted: string[] = [];
  const from = vi.fn((table: string) => {
    const rows = (tables[table] ??= []);
    const query = {
      select: () => query,
      order: () => query,
      range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error: null }),
      insert: async (added: Row[]) => {
        inserted.push(table);
        rows.push(...added.map((row, index) => ({ id: `${table}-${rows.length + index}`, ...row })));
        return { error: null };
      },
    };
    return query;
  });
  // cast: only from() and its query chain are faked
  return { tables, inserted, from, supabase: { from } as unknown as SupabaseClient<Database> };
}

describe("ensureLocalReference refuses", () => {
  it.each<[string, Target]>([
    ["the hosted project", { ...LOCAL, mode: "hosted", url: "https://abc.supabase.co", projectRef: "abc" }],
    ["a hosted target with a local URL", { ...LOCAL, mode: "hosted" }],
    ["a local target with another URL", { ...LOCAL, url: "https://abc.supabase.co" }],
  ])("%s, before any query", async (_case, target) => {
    const { supabase, from } = fakeDatabase();

    await expect(ensureLocalReference(target, supabase, 2026)).rejects.toThrow(/only.*local/);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("ensureLocalReference", () => {
  it("fills an empty database", async () => {
    const { supabase, tables } = fakeDatabase();

    await ensureLocalReference(LOCAL, supabase, 2026);

    expect(tables.conferences).toHaveLength(32);
    // The conference dashboards filter on is_power_conference = false, which null never matches.
    expect(tables.conferences).toContainEqual(
      expect.objectContaining({
        key: "wcc",
        is_power_conference: false,
        conference_logo: "/conference-logos/WCCLogo.png",
      }),
    );
    expect(tables.programs).toHaveLength(363);
    expect(tables.programs).toContainEqual(expect.objectContaining({ slug: "duke", name: "Duke", cbbd_team_id: 72 }));
    expect(tables.years).toEqual([{ id: "years-0", year: 2026 }]);
    expect(tables.tournament_scoring_rules).toEqual([
      expect.objectContaining({ year_id: "years-0", version: "1.0.0" }),
    ]);
    const nameOf = new Map(tables.rounds.map((round) => [round.id, round.round_name]));
    expect(tables.tournament_round_scoring.map((row) => [nameOf.get(row.round_id), row.score])).toEqual([
      ["1", 10],
      ["2", 20],
      ["sweet sixteen", 40],
      ["elite eight", 80],
      ["final four", 160],
      ["finals", 320],
    ]);
  });

  it("inserts nothing into a full database", async () => {
    const { supabase, inserted } = fakeDatabase();
    await ensureLocalReference(LOCAL, supabase, 2026);
    inserted.length = 0;

    await ensureLocalReference(LOCAL, supabase, 2026);

    expect(inserted).toEqual([]);
  });

  it("adds only a missing season", async () => {
    const { supabase, inserted, tables } = fakeDatabase();
    await ensureLocalReference(LOCAL, supabase, 2026);
    inserted.length = 0;

    await ensureLocalReference(LOCAL, supabase, 2027);

    expect(inserted).toEqual(["years", "tournament_scoring_rules"]);
    expect(tables.years.map((row) => row.year)).toEqual([2026, 2027]);
  });

  it("adds only the rows that are absent, and leaves the others as they are", async () => {
    const { supabase, tables } = fakeDatabase({
      conferences: [{ id: "c", key: "acc", conference: "My ACC" }],
      programs: [
        { id: "p", slug: "duke", name: "My Duke", cbbd_team_id: 72 },
        // Renamed by a sync: the slug here isn't ours, but the CBBD id is taken.
        { id: "q", slug: "iowa-hawks", name: "Iowa Hawks", cbbd_team_id: 118 },
      ],
      rounds: [{ id: "r", round_name: "1" }],
      tournament_round_scoring: [{ id: "s", round_id: "r", score: 11 }],
    });
    const iowa = loadLocalReference().programs.find((program) => program.slug === "iowa");
    tables.programs[1].cbbd_team_id = iowa?.cbbd_team_id;

    await ensureLocalReference(LOCAL, supabase, 2026);

    expect(tables.conferences).toHaveLength(32);
    expect(tables.conferences[0].conference).toBe("My ACC");
    expect(tables.programs).toHaveLength(363);
    expect(tables.programs.filter((row) => row.slug === "iowa")).toEqual([]);
    expect(tables.tournament_round_scoring).toHaveLength(6);
    expect(tables.tournament_round_scoring[0].score).toBe(11);
  });

  it("throws a failed insert", async () => {
    const { from } = fakeDatabase();
    const failing = (table: string) => ({
      ...from(table),
      insert: async () => ({ error: { message: "boom" } }),
    });
    // cast: only from() and its query chain are faked
    const supabase = { from: failing } as unknown as SupabaseClient<Database>;

    await expect(ensureLocalReference(LOCAL, supabase, 2026)).rejects.toThrow("Failed to add local conferences: boom");
  });
});

describe("the checked-in reference file", () => {
  const { conferences, programs, rounds } = loadLocalReference();

  it("has our 32 conferences", () => {
    const ours = buildRegistryConferences().map(({ key, conference }) => ({ key, conference }));

    expect(conferences).toHaveLength(32);
    const names = conferences.map(({ key, conference }) => ({ key, conference }));
    expect(names.sort((a, b) => a.key.localeCompare(b.key))).toEqual(
      ours.sort((a, b) => (a.key ?? "").localeCompare(b.key ?? "")),
    );
  });

  it("marks the power conferences, and gives each conference a logo we have", () => {
    const power = conferences.filter((conference) => conference.is_power_conference).map(({ key }) => key);

    expect(power.sort()).toEqual(["acc", "big12", "bigEast", "bigTen", "pac12", "sec"]);
    expect(conferences.filter(({ conference_logo }) => !existsSync(`public${conference_logo}`))).toEqual([]);
  });

  it("has our 363 programs, each with its own slug and CBBD id", () => {
    expect(programs.map((program) => program.slug).sort()).toEqual(
      buildRegistryPrograms()
        .map((program) => program.slug)
        .sort(),
    );
    expect(new Set(programs.map((program) => program.slug)).size).toBe(363);
    expect(new Set(programs.map((program) => program.cbbd_team_id)).size).toBe(363);
  });

  it("has every conference and program the link file names", () => {
    const linkFile = loadLinkFile();
    const keys = new Set(conferences.map((conference) => conference.key));
    const slugs = new Set(programs.map((program) => program.slug));

    expect(Object.keys(linkFile.conferences).filter((key) => !keys.has(key))).toEqual([]);
    expect(Object.keys(linkFile.programs).filter((slug) => !slugs.has(slug))).toEqual([]);
  });

  it("has the rounds the app knows, with points for the scored ones", () => {
    expect(rounds.map((round) => round.name).sort()).toEqual(Object.keys(ROUND_BY_NAME).sort());
    expect(rounds.map((round) => round.points)).toEqual([10, 20, 40, 80, 160, 320, null]);
  });
});
