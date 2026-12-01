import { describe, expect, it, vi } from "vitest";

const createClient = vi.fn(() => ({ client: true }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (...args: unknown[]) => createClient(...(args as [])),
}));

import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";

describe("createSupabaseAnonClient", () => {
  it("uses the anon key with no session, so it never reads cookies", () => {
    const client = createSupabaseAnonClient();

    expect(client).toEqual({ client: true });
    expect(createClient).toHaveBeenCalledWith(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });
});
