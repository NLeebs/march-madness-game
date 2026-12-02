import { beforeEach, describe, expect, it, vi } from "vitest";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { buildUserTotalStats } from "@/tests/factories";

vi.mock("@/infrastructure/db/supabaseServer", () => ({
  createSupabaseServerClient: vi.fn(),
}));

type QueryResult = { data: unknown; error: { message: string } | null };

const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();

/** Wires the from().select().eq().eq().maybeSingle() chain to resolve to `result`. */
function mockQuery(result: QueryResult) {
  maybeSingle.mockResolvedValue(result);
  const filters = { eq, maybeSingle };
  eq.mockReturnValue(filters);
  select.mockReturnValue(filters);
  from.mockReturnValue({ select });
  // cast: only the from().select().eq().eq().maybeSingle() chain is faked
  vi.mocked(createSupabaseServerClient).mockReturnValue(
    { from } as unknown as ReturnType<typeof createSupabaseServerClient>
  );
}

describe("TournamentRepository.getUserTotalStatsByYearId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when the player has no stats row for the year", async () => {
    mockQuery({ data: null, error: null });

    const stats = await new TournamentRepository().getUserTotalStatsByYearId("u1", "y1");

    expect(stats).toBeNull();
  });

  it("returns the player's stats row for the year", async () => {
    const row = buildUserTotalStats();
    mockQuery({ data: row, error: null });

    const stats = await new TournamentRepository().getUserTotalStatsByYearId("u1", "y1");

    expect(from).toHaveBeenCalledWith("user_total_stats");
    expect(eq).toHaveBeenCalledWith("user_id", "u1");
    expect(eq).toHaveBeenCalledWith("year_id", "y1");
    expect(stats).toEqual(row);
  });

  it("throws on a Supabase error", async () => {
    mockQuery({ data: null, error: { message: "connection refused" } });

    await expect(
      new TournamentRepository().getUserTotalStatsByYearId("u1", "y1")
    ).rejects.toThrow("Failed to fetch user total stats: connection refused");
  });
});
