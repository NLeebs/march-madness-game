import { beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitRepository } from "@/infrastructure/db/RateLimitRepository";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";

vi.mock("@/infrastructure/db/supabaseServiceRole", () => ({
  createSupabaseServiceRoleClient: vi.fn(),
}));

const rpc = vi.fn();

describe("RateLimitRepository.check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // cast: only rpc() is faked
    vi.mocked(createSupabaseServiceRoleClient).mockReturnValue(
      { rpc } as unknown as ReturnType<typeof createSupabaseServiceRoleClient>,
    );
  });

  it("calls check_rate_limits with parallel arrays and maps a denied key", async () => {
    rpc.mockResolvedValue({
      data: [{ denied_key: "a", retry_after_seconds: 12 }],
      error: null,
    });

    const result = await new RateLimitRepository().check([
      { key: "a", windowSeconds: 60, limit: 10, increment: true },
      { key: "b", windowSeconds: 86400, limit: 200, increment: false },
    ]);

    expect(rpc).toHaveBeenCalledWith("check_rate_limits", {
      p_keys: ["a", "b"],
      p_window_seconds: [60, 86400],
      p_limits: [10, 200],
      p_increments: [true, false],
    });
    expect(result).toEqual({ deniedKey: "a", retryAfterSeconds: 12 });
  });

  it("returns nulls when no key is denied", async () => {
    rpc.mockResolvedValue({
      data: [{ denied_key: null, retry_after_seconds: null }],
      error: null,
    });

    const result = await new RateLimitRepository().check([
      { key: "a", windowSeconds: 60, limit: 10, increment: true },
    ]);

    expect(result).toEqual({ deniedKey: null, retryAfterSeconds: null });
  });

  it("throws on a Supabase error", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });

    await expect(
      new RateLimitRepository().check([{ key: "a", windowSeconds: 60, limit: 10, increment: true }]),
    ).rejects.toThrow("Failed to check rate limit: boom");
  });

  it("throws when the RPC returns no row", async () => {
    rpc.mockResolvedValue({ data: [], error: null });

    await expect(
      new RateLimitRepository().check([{ key: "a", windowSeconds: 60, limit: 10, increment: true }]),
    ).rejects.toThrow("Failed to check rate limit: no result");
  });
});
