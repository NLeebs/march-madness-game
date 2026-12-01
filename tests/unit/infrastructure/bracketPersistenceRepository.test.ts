import { beforeEach, describe, expect, it, vi } from "vitest";
import { BracketPersistenceRepository } from "@/infrastructure/db/BracketPersistenceRepository";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import type { PersistBracketPayload } from "@/models/appStatsData";

vi.mock("@/infrastructure/db/supabaseServiceRole", () => ({
  createSupabaseServiceRoleClient: vi.fn(),
}));

const rpc = vi.fn();

// cast: the payload's shape is the RPC's business; the repository only passes it through
const payload = { year_id: "year-1" } as unknown as PersistBracketPayload;

describe("BracketPersistenceRepository.persistBracket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // cast: only rpc() is faked
    vi.mocked(createSupabaseServiceRoleClient).mockReturnValue(
      { rpc } as unknown as ReturnType<typeof createSupabaseServiceRoleClient>,
    );
  });

  it("calls persist_bracket with the payload and returns the bracket id", async () => {
    rpc.mockResolvedValue({ data: "bracket-uuid", error: null });

    const id = await new BracketPersistenceRepository().persistBracket(payload);

    expect(rpc).toHaveBeenCalledWith("persist_bracket", { payload });
    expect(id).toBe("bracket-uuid");
  });

  it("throws on a Supabase error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });

    await expect(
      new BracketPersistenceRepository().persistBracket(payload),
    ).rejects.toThrow("Failed to persist bracket: boom");
  });
});
