import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type SetAll = (
  cookies: { name: string; value: string; options: Record<string, unknown> }[],
  headers: Record<string, string>
) => void;

let writeCookies: ((setAll: SetAll) => void) | null = null;

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: SetAll } }) => ({
    auth: {
      getUser: async () => {
        writeCookies?.(opts.cookies.setAll);
        return { data: { user: null }, error: null };
      },
    },
  }),
}));

import { refreshSupabaseSession } from "@/utils/supabase/refreshSupabaseSession";

const CACHE_HEADERS = {
  "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0",
  Expires: "0",
  Pragma: "no-cache",
};

describe("refreshSupabaseSession", () => {
  beforeEach(() => {
    writeCookies = null;
  });

  it("sets refreshed cookies and the no-cache headers Supabase asks for", async () => {
    writeCookies = (setAll) =>
      setAll([{ name: "sb-x-auth-token", value: "v", options: { path: "/" } }], CACHE_HEADERS);

    const response = await refreshSupabaseSession(new NextRequest("http://localhost/"));

    expect(response.cookies.get("sb-x-auth-token")?.value).toBe("v");
    for (const [key, value] of Object.entries(CACHE_HEADERS)) {
      expect(response.headers.get(key)).toBe(value);
    }
  });

  it("keeps the cookies and no-cache headers of every setAll call in one request", async () => {
    // @supabase/ssr sends the cache headers only on a client's first setAll;
    // later calls (e.g. a sign-out right after a refresh) pass {}.
    writeCookies = (setAll) => {
      setAll([{ name: "sb-x-auth-token", value: "v", options: { path: "/" } }], CACHE_HEADERS);
      setAll([{ name: "sb-x-auth-token-code-verifier", value: "", options: { path: "/", maxAge: 0 } }], {});
    };

    const response = await refreshSupabaseSession(new NextRequest("http://localhost/"));

    expect(response.cookies.get("sb-x-auth-token")?.value).toBe("v");
    expect(response.cookies.get("sb-x-auth-token-code-verifier")).toBeDefined();
    for (const [key, value] of Object.entries(CACHE_HEADERS)) {
      expect(response.headers.get(key)).toBe(value);
    }
  });

  it("adds no cache headers when the session wasn't refreshed", async () => {
    const response = await refreshSupabaseSession(new NextRequest("http://localhost/"));

    expect(response.headers.get("Cache-Control")).toBeNull();
    expect(response.cookies.getAll()).toEqual([]);
  });
});
