import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { waitFor, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/src/app/createQueryClient";
import { useApiQuery } from "@/src/hooks/useApiQuery";
import { endExpiredSession } from "@/src/utils/endExpiredSession";
import { jsonResponse } from "../hooks/renderQueryHook";

vi.mock("@/src/utils/endExpiredSession", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/utils/endExpiredSession")>()),
  endExpiredSession: vi.fn().mockResolvedValue(undefined),
}));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs one query on the app's QueryClient and waits for it to fail. */
async function failQuery(status: number, code: string) {
  // A fresh Response per attempt: a body can be read only once.
  fetchMock.mockImplementation(async () => jsonResponse(status, { error: { message: "m", code } }));
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useApiQuery(["teams"], "/api/teams", "fetch teams"),
    { wrapper },
  );
  await waitFor(() => expect(result.current.isError).toBe(true));
}

describe("createQueryClient session handling", () => {
  it("ends the session when a query answers 401 SIGN_IN_REQUIRED", async () => {
    await failQuery(401, "SIGN_IN_REQUIRED");

    expect(endExpiredSession).toHaveBeenCalledTimes(1);
  });

  it("ends the session when a query answers 401 UNAUTHORIZED_USER_ACCESS", async () => {
    await failQuery(401, "UNAUTHORIZED_USER_ACCESS");

    expect(endExpiredSession).toHaveBeenCalledTimes(1);
  });

  it("keeps the session on a 503 AUTH_UNAVAILABLE (an Auth outage is not a sign-out)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchMock.mockImplementation(async () =>
        jsonResponse(503, { error: { message: "m", code: "AUTH_UNAVAILABLE" } }),
      );
      const queryClient = createQueryClient();
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      );
      const { result } = renderHook(
        () => useApiQuery(["teams"], "/api/teams", "fetch teams"),
        { wrapper },
      );
      // A 503 is retried with backoff; run the retries out.
      await vi.runAllTimersAsync();
      await waitFor(() => expect(result.current.isError).toBe(true));
      // The error that reaches QueryCache.onError must carry the code under test.
      expect(result.current.error).toMatchObject({ statusCode: 503, code: "AUTH_UNAVAILABLE" });
    } finally {
      vi.useRealTimers();
    }

    expect(endExpiredSession).not.toHaveBeenCalled();
  });

  it("keeps the session on a 403 FORBIDDEN_USER_ACCESS", async () => {
    await failQuery(403, "FORBIDDEN_USER_ACCESS");

    expect(endExpiredSession).not.toHaveBeenCalled();
  });
});
