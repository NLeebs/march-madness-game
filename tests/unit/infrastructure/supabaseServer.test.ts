import { beforeEach, describe, expect, it, vi } from "vitest";

// Next 16's cookies() returns a promise. The server client stays synchronous (repositories create
// it in their constructors) and awaits the cookie store inside its cookie callbacks.

const store = vi.hoisted(() => ({
  getAll: vi.fn(() => [{ name: "sb", value: "1" }]),
  set: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: vi.fn(() => Promise.resolve(store)) }));

type CookieOptions = {
  getAll: () => Promise<unknown>;
  setAll: (cookies: { name: string; value: string; options: object }[], headers: object) => Promise<void>;
};

const captured = vi.hoisted(() => ({ options: undefined as unknown }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn((_url: string, _key: string, options: { cookies: unknown }) => {
    captured.options = options.cookies;
    return {};
  }),
}));

import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";

function cookieOptions(): CookieOptions {
  const client = createSupabaseServerClient();
  expect(client).not.toBeInstanceOf(Promise);
  return captured.options as CookieOptions;
}

describe("createSupabaseServerClient", () => {
  beforeEach(() => {
    store.set.mockReset();
  });

  it("reads cookies from the awaited store", async () => {
    await expect(cookieOptions().getAll()).resolves.toEqual([{ name: "sb", value: "1" }]);
  });

  it("writes refreshed cookies to the awaited store", async () => {
    await cookieOptions().setAll([{ name: "sb", value: "2", options: {} }], {});
    expect(store.set).toHaveBeenCalledWith("sb", "2", {});
  });

  it("ignores a write from a Server Component", async () => {
    store.set.mockImplementation(() => {
      throw new Error("Cookies can only be modified in a Server Action or Route Handler");
    });
    await expect(cookieOptions().setAll([{ name: "sb", value: "2", options: {} }], {})).resolves.toBeUndefined();
  });
});
