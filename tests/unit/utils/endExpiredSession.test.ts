import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { supabase } from "@/infrastructure/db/supabaseClient";
import {
  endExpiredSession,
  isSessionEndedError,
  noteDeliberateSignOut,
} from "@/src/utils/endExpiredSession";
import { AppError } from "@/utils/errorHandling";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));

const MESSAGE = "Your session ended. Please log in again.";
const AUTH_COOKIE = "sb-abc-auth-token";

type SessionResult = Awaited<ReturnType<typeof supabase.auth.getSession>>;
type SignOutResult = Awaited<ReturnType<typeof supabase.auth.signOut>>;

/**
 * A fake auth client: `stored` is the session in this browser. getSession
 * reports it; signOut clears it unless the test makes it fail.
 */
let stored: { access_token: string } | null;
let sessionError: Error | null;

function mockAuth() {
  // cast: only data.session and error matter to endExpiredSession
  vi.mocked(supabase.auth.getSession).mockImplementation(
    async () => ({ data: { session: stored }, error: sessionError }) as unknown as SessionResult,
  );
  vi.mocked(supabase.auth.signOut).mockImplementation(async () => {
    stored = null;
    sessionError = null;
    return { error: null };
  });
}

function clearCookies() {
  for (const name of document.cookie.split(";").map((c) => c.split("=")[0].trim())) {
    if (name) document.cookie = `${name}=; path=/; max-age=0`;
  }
}

describe("isSessionEndedError", () => {
  it.each(["SIGN_IN_REQUIRED", "UNAUTHORIZED_USER_ACCESS"])(
    "is true for a 401 %s",
    (code) => {
      expect(isSessionEndedError(new AppError("x", 401, true, code))).toBe(true);
    },
  );

  it.each([
    ["a 403 FORBIDDEN_USER_ACCESS", new AppError("x", 403, true, "FORBIDDEN_USER_ACCESS")],
    ["a 503 AUTH_UNAVAILABLE", new AppError("x", 503, true, "AUTH_UNAVAILABLE")],
    ["a 401 with no code", new AppError("x", 401)],
    ["a plain Error", new Error("x")],
  ])("is false for %s", (_label, error) => {
    expect(isSessionEndedError(error)).toBe(false);
  });
});

describe("endExpiredSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stored = { access_token: "t" };
    sessionError = null;
    mockAuth();
  });

  afterEach(() => {
    clearCookies();
    vi.restoreAllMocks();
  });

  it("signs out locally and shows one session-ended toast", async () => {
    await endExpiredSession();

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(stored).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  it("uses the same toast id every time, so many failed queries show one toast", async () => {
    await endExpiredSession();
    stored = { access_token: "t" };
    await endExpiredSession();

    expect(vi.mocked(toast.info).mock.calls.map((call) => call[1])).toEqual([
      { id: "session-ended" },
      { id: "session-ended" },
    ]);
  });

  it("clears the auth cookies and signs out again when the logout request fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    document.cookie = `${AUTH_COOKIE}.0=chunk0; path=/`;
    document.cookie = `${AUTH_COOKIE}.1=chunk1; path=/`;
    document.cookie = "unrelated=keep; path=/";
    // The logout request fails (network blip) and auth-js keeps the session,
    // until the session is no longer in storage: then signOut works offline.
    vi.mocked(supabase.auth.signOut).mockImplementation(async () => {
      if (document.cookie.includes(AUTH_COOKIE)) {
        return { error: new Error("Failed to fetch") } as SignOutResult;
      }
      stored = null;
      return { error: null };
    });

    await expect(endExpiredSession()).resolves.toBeUndefined();

    expect(document.cookie).not.toContain(AUTH_COOKIE);
    expect(document.cookie).toContain("unrelated=keep");
    expect(stored).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("does not say the session ended, and logs, when the session cannot be cleared", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(supabase.auth.signOut).mockRejectedValue(new Error("network down"));

    await expect(endExpiredSession()).resolves.toBeUndefined();

    expect(toast.info).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("does not log when signOut returns an error but the session is gone (refresh token revoked)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(supabase.auth.signOut).mockImplementation(async () => {
      stored = null; // auth-js removed the session itself when the refresh failed
      return { error: new Error("Invalid Refresh Token") } as SignOutResult;
    });

    await endExpiredSession();

    expect(errorSpy).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  it("treats a getSession error as a session still to clear (auth-js keeps it on a retryable refresh error)", async () => {
    sessionError = new Error("Failed to fetch");
    stored = null;

    await endExpiredSession();

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  it("shows the toast when auth-js already removed the session (no sign-out needed)", async () => {
    stored = null;

    await endExpiredSession();

    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  describe("after a deliberate logout", () => {
    it("shows no toast for 401s that arrive once the player has logged out", async () => {
      noteDeliberateSignOut();
      stored = null;

      await endExpiredSession();

      expect(toast.info).not.toHaveBeenCalled();
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
    });

    it("handles session-ended errors again once the player has signed back in", async () => {
      noteDeliberateSignOut();
      stored = { access_token: "new" };

      await endExpiredSession();

      expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
    });
  });
});
