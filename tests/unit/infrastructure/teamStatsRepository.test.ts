import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { GameDataError } from "@/src/functions/generic/GameDataError";

vi.mock("@/infrastructure/db/supabaseAnon", () => ({ createSupabaseAnonClient: vi.fn() }));

type Result = { data: unknown; error: { message: string } | null };
type Client = SupabaseClient<Database>;

/** A chainable query: every builder method returns itself and awaiting it (or maybeSingle) gives `result`. */
function query(result: Result | (() => Result)) {
  const get = () => (typeof result === "function" ? result() : result);
  const q: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ["select", "eq", "order", "limit"]) q[m] = vi.fn(() => q);
  q.maybeSingle = vi.fn(async () => get());
  q.range = vi.fn(async () => get());
  const thenable = Object.assign(q, { then: (res: (r: Result) => unknown) => Promise.resolve(get()).then(res) });
  return thenable;
}

function client(q: ReturnType<typeof query>) {
  const from = vi.fn(() => q);
  // cast: only from() and its query chain are faked
  return { client: { from } as unknown as Client, from };
}

describe("TeamStatsRepository snapshots", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the anon client by default", async () => {
    const { client: c } = client(query({ data: null, error: null }));
    vi.mocked(createSupabaseAnonClient).mockReturnValue(c);
    await new TeamStatsRepository().getLatestPublishedSnapshotId("y1");
    expect(createSupabaseAnonClient).toHaveBeenCalled();
  });

  describe("getLatestPublishedSnapshotId", () => {
    it("returns the newest published snapshot id", async () => {
      const q = query({ data: { id: "s1" }, error: null });
      const { client: c, from } = client(q);
      expect(await new TeamStatsRepository(c).getLatestPublishedSnapshotId("y1")).toBe("s1");
      expect(from).toHaveBeenCalledWith("team_stat_snapshots");
      expect(q.select).toHaveBeenCalledWith("id");
      expect(q.eq).toHaveBeenCalledWith("year_id", "y1");
      expect(q.eq).toHaveBeenCalledWith("status", "published");
      expect(q.order).toHaveBeenCalledWith("published_at", { ascending: false });
      expect(q.limit).toHaveBeenCalledWith(1);
    });
    it("returns null with no row", async () => {
      const { client: c } = client(query({ data: null, error: null }));
      expect(await new TeamStatsRepository(c).getLatestPublishedSnapshotId("y1")).toBeNull();
    });
    it("throws on error", async () => {
      const { client: c } = client(query({ data: null, error: { message: "boom" } }));
      await expect(new TeamStatsRepository(c).getLatestPublishedSnapshotId("y1")).rejects.toThrow(
        "Failed to fetch latest published snapshot: boom",
      );
    });
  });

  describe("getPublishedSnapshot", () => {
    it("maps the row", async () => {
      const q = query({ data: { id: "s1", year_id: "y1" }, error: null });
      const { client: c } = client(q);
      expect(await new TeamStatsRepository(c).getPublishedSnapshot("s1")).toEqual({ id: "s1", yearId: "y1" });
      expect(q.select).toHaveBeenCalledWith("id, year_id");
      expect(q.eq).toHaveBeenCalledWith("id", "s1");
      expect(q.eq).toHaveBeenCalledWith("status", "published");
    });
    it("returns null with no row", async () => {
      const { client: c } = client(query({ data: null, error: null }));
      expect(await new TeamStatsRepository(c).getPublishedSnapshot("s1")).toBeNull();
    });
    it("throws on error", async () => {
      const { client: c } = client(query({ data: null, error: { message: "boom" } }));
      await expect(new TeamStatsRepository(c).getPublishedSnapshot("s1")).rejects.toThrow(
        "Failed to fetch published snapshot: boom",
      );
    });
  });

  describe("getSnapshotStatsRows", () => {
    it("reads a second page when the first is full", async () => {
      const full = Array.from({ length: 1000 }, (_, i) => ({ team_id: `t${i}` }));
      const pages = [{ data: full, error: null }, { data: [{ team_id: "last" }], error: null }];
      const q = query(() => pages.shift()!);
      const { client: c, from } = client(q);
      const rows = await new TeamStatsRepository(c).getSnapshotStatsRows("s1");
      expect(rows).toHaveLength(1001);
      expect(from).toHaveBeenCalledWith("team_season_stats");
      expect(q.eq).toHaveBeenCalledWith("snapshot_id", "s1");
      expect(q.order).toHaveBeenCalledWith("team_id");
      expect(q.range).toHaveBeenNthCalledWith(1, 0, 999);
      expect(q.range).toHaveBeenNthCalledWith(2, 1000, 1999);
    });
    it("throws GameDataError on zero rows", async () => {
      const { client: c } = client(query({ data: [], error: null }));
      const err = await new TeamStatsRepository(c).getSnapshotStatsRows("s1").catch((e) => e);
      expect(err).toBeInstanceOf(GameDataError);
      expect(err.message).toBe("Published snapshot has no stats rows");
    });
    it("throws on error", async () => {
      const { client: c } = client(query({ data: null, error: { message: "boom" } }));
      await expect(new TeamStatsRepository(c).getSnapshotStatsRows("s1")).rejects.toThrow("Failed to read rows: boom");
    });
  });

  describe("getPublishedYears", () => {
    const row = (year_id: string, as_of: string, is_final = false) => ({ year_id, as_of, is_final });

    it("gives each year once, with its last published snapshot", async () => {
      const q = query({
        data: [row("y27", "2027-01-10"), row("y27", "2027-01-03"), row("y26", "2026-03-15", true)],
        error: null,
      });
      const { client: c, from } = client(q);
      expect(await new TeamStatsRepository(c).getPublishedYears()).toEqual([
        { yearId: "y27", statsAsOf: "2027-01-10", isComplete: false },
        { yearId: "y26", statsAsOf: "2026-03-15", isComplete: true },
      ]);
      expect(from).toHaveBeenCalledWith("team_stat_snapshots");
      expect(q.select).toHaveBeenCalledWith("year_id, as_of, is_final");
      expect(q.eq).toHaveBeenCalledWith("status", "published");
      expect(q.order).toHaveBeenCalledWith("published_at", { ascending: false });
    });
    it("goes by what was published last, not by the latest day, as the game does", async () => {
      const { client: c } = client(query({ data: [row("y27", "2027-01-03"), row("y27", "2027-01-10")], error: null }));
      expect(await new TeamStatsRepository(c).getPublishedYears()).toEqual([
        { yearId: "y27", statsAsOf: "2027-01-03", isComplete: false },
      ]);
    });
    it("throws on error", async () => {
      const { client: c } = client(query({ data: null, error: { message: "boom" } }));
      await expect(new TeamStatsRepository(c).getPublishedYears()).rejects.toThrow(
        "Failed to fetch years with published stats: boom",
      );
    });
  });
});
