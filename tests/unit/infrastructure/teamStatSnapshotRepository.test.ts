import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { TeamStatSnapshotRepository } from "@/infrastructure/db/TeamStatSnapshotRepository";
import type { SnapshotPayload } from "@/models/teamRegistry";
import { buildStoredChecks, buildTeamStatColumns } from "@/tests/factories";
import type { Database } from "@/types/database";

type Result = { data: unknown; error: { message: string } | null; status?: number };

const BOOM: Result = { data: null, error: { message: "boom" } };
const rows = (data: unknown): Result => ({ data, error: null });

/** A repository whose one table answers with `results` in order. Every builder method chains. */
function withTable(...results: Result[]) {
  const next = async () => {
    const result = results.shift();
    if (!result) throw new Error("no more results");
    return result;
  };
  const query: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ["select", "eq", "order"]) query[method] = vi.fn(() => query);
  query.maybeSingle = vi.fn(next);
  query.range = vi.fn(next);
  const from = vi.fn((_table: string) => query);
  // cast: only from() and its query chain are faked
  const repository = new TeamStatSnapshotRepository({ from } as unknown as SupabaseClient<Database>);
  return { repository, query, from };
}

function withRpc(result: Result) {
  const rpc = vi.fn(async () => result);
  // cast: only rpc() is faked
  return { rpc, repository: new TeamStatSnapshotRepository({ rpc } as unknown as SupabaseClient<Database>) };
}

const ROW = {
  id: "s1",
  year_id: "y1",
  source: "cbbd",
  as_of: "2027-01-03",
  status: "published",
  is_final: false,
  checks: { version: 1 },
  created_at: "2027-01-04T11:00:00Z",
  published_at: "2027-01-04T11:00:01Z",
  years: { year: 2027 },
};
const INFO = {
  id: "s1",
  yearId: "y1",
  year: 2027,
  source: "cbbd",
  asOf: "2027-01-03",
  status: "published",
  isFinal: false,
  checks: { version: 1 },
  createdAt: "2027-01-04T11:00:00Z",
  publishedAt: "2027-01-04T11:00:01Z",
};

describe("TeamStatSnapshotRepository snapshots", () => {
  it("lists every page of a year's snapshots, the newest day first", async () => {
    const full = Array.from({ length: 1000 }, (_, index) => ({ ...ROW, id: `s${index}` }));
    const { repository, query, from } = withTable(rows(full), rows([ROW]));

    const snapshots = await repository.listSnapshots("y1");

    expect(snapshots).toHaveLength(1001);
    expect(snapshots[1000]).toEqual(INFO);
    expect(from).toHaveBeenCalledWith("team_stat_snapshots");
    expect(query.eq).toHaveBeenCalledWith("year_id", "y1");
    expect(query.order.mock.calls.slice(0, 3)).toEqual([
      ["as_of", { ascending: false }],
      ["created_at", { ascending: false }],
      ["id"],
    ]);
  });

  it("reads one snapshot, or null", async () => {
    const { repository, query } = withTable(rows(ROW), rows(null));

    expect(await repository.getSnapshot("s1")).toEqual(INFO);
    expect(query.eq).toHaveBeenCalledWith("id", "s1");
    expect(await repository.getSnapshot("s2")).toBeNull();
  });

  it("throws on error, or on a source or status it doesn't know", async () => {
    await expect(withTable(BOOM).repository.listSnapshots("y1")).rejects.toThrow("Failed to read rows: boom");
    await expect(withTable(BOOM).repository.getSnapshot("s1")).rejects.toThrow("Failed to fetch snapshot: boom");
    await expect(withTable(rows({ ...ROW, source: "espn" })).repository.getSnapshot("s1")).rejects.toThrow(/espn/);
    await expect(withTable(rows({ ...ROW, status: "gone" })).repository.getSnapshot("s1")).rejects.toThrow(/gone/);
  });
});

describe("TeamStatSnapshotRepository.getStatsByCbbdId", () => {
  const row = (id: number | null, stats: Record<string, unknown> = {}) => ({
    team_id: `team-${id}`,
    ...buildTeamStatColumns(),
    ...stats,
    teams: { programs: id === null ? null : { cbbd_team_id: id } },
  });

  it("reads every page, with numbers for the database's numeric strings", async () => {
    const full = Array.from({ length: 1000 }, (_, index) => row(index + 1));
    const { repository, query, from } = withTable(
      rows(full),
      rows([row(5000, { possessions: "70.5", two_point_pct: "0.512", rpi_rank: 7 })]),
    );

    const stats = await repository.getStatsByCbbdId("s1");

    expect(stats.size).toBe(1001);
    expect(stats.get(5000)).toStrictEqual(
      buildTeamStatColumns({ possessions: 70.5, two_point_pct: 0.512, rpi_rank: 7 }),
    );
    expect(from).toHaveBeenCalledWith("team_season_stats");
    expect(query.eq).toHaveBeenCalledWith("snapshot_id", "s1");
    expect(query.order).toHaveBeenCalledWith("team_id");
    expect(query.range).toHaveBeenNthCalledWith(2, 1000, 1999);
  });

  it("refuses a team with no CBBD id instead of dropping it", async () => {
    await expect(withTable(rows([row(null)])).repository.getStatsByCbbdId("s1")).rejects.toThrow(/team-null.*CBBD/);
  });

  it("throws on error", async () => {
    await expect(withTable(BOOM).repository.getStatsByCbbdId("s1")).rejects.toThrow("Failed to read rows: boom");
  });
});

describe("TeamStatSnapshotRepository writes", () => {
  const payload: SnapshotPayload = {
    year: 2027,
    source: "cbbd",
    as_of: "2027-01-03",
    checks: buildStoredChecks(),
    teams: [{ team_id: "t1", ...buildTeamStatColumns() }],
  };

  it("ingests a draft and returns its id", async () => {
    const { rpc, repository } = withRpc(rows("s1"));

    expect(await repository.ingest(payload)).toBe("s1");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("ingest_team_stat_snapshot", { payload });
  });

  it.each([true, false])("publishes a draft (final: %s)", async (final) => {
    const { rpc, repository } = withRpc(rows(null));

    await repository.publish("s1", final);

    expect(rpc).toHaveBeenCalledExactlyOnceWith("publish_team_stat_snapshot", { p_snapshot_id: "s1", p_final: final });
  });

  const writes: [string, (repository: TeamStatSnapshotRepository) => Promise<unknown>][] = [
    ["Failed to save the snapshot", (repository) => repository.ingest(payload)],
    ["Failed to publish the snapshot", (repository) => repository.publish("s1", false)],
  ];

  it.each(writes)("%s: gives the database's refusal as it is", async (message, write) => {
    const { repository } = withRpc({ data: null, error: { message: "refused" }, status: 400 });

    await expect(write(repository)).rejects.toThrow(new RegExp(`^${message}: refused$`));
  });

  it.each(writes.flatMap(([message, write]) => [0, 502, 503, 504].map((status) => [message, status, write] as const)))(
    "%s: status %i may have gone through",
    async (message, status, write) => {
      const { repository } = withRpc({ data: null, error: { message: "no answer" }, status });

      await expect(write(repository)).rejects.toThrow(
        `${message}: no answer (the write may have gone through; check with stats:report)`,
      );
    },
  );
});
