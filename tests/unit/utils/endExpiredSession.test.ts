import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { endExpiredSession, isSessionEndedError } from "@/src/utils/endExpiredSession";
import { AppError } from "@/utils/errorHandling";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));

const MESSAGE = "Your session ended. Please log in again.";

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
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  it("signs out locally and shows one session-ended toast", async () => {
    await endExpiredSession();

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  it("uses the same toast id every time, so many failed queries show one toast", async () => {
    await endExpiredSession();
    await endExpiredSession();

    expect(vi.mocked(toast.info).mock.calls.map((call) => call[1])).toEqual([
      { id: "session-ended" },
      { id: "session-ended" },
    ]);
  });

  it("does not throw when signOut rejects, and still shows the toast", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(supabase.auth.signOut).mockRejectedValue(new Error("network down"));

    await expect(endExpiredSession()).resolves.toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });

  it("does not throw when signOut answers with an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // cast: only the error field of signOut's result matters here
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: new Error("session missing"),
    } as Awaited<ReturnType<typeof supabase.auth.signOut>>);

    await expect(endExpiredSession()).resolves.toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith(MESSAGE, { id: "session-ended" });
  });
});
