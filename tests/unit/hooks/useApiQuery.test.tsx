import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/src/app/createQueryClient";
import { renderHook } from "@testing-library/react";
import { retryApiQuery, useApiQuery } from "@/src/hooks/useApiQuery";
import { AppError } from "@/utils/errorHandling";
import { jsonResponse, renderQueryHook } from "./renderQueryHook";

const YEARS = [{ id: "y1", year: 2025 }];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useApiQuery", () => {
  it("fetches the path and returns the data", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, YEARS));

    const { result } = renderQueryHook(() =>
      useApiQuery<typeof YEARS>(["years"], "/api/years", "fetch years"),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(YEARS);
    expect(fetchMock).toHaveBeenCalledWith("/api/years");
  });

  it("stores the data under the given query key", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, YEARS));

    const { result, queryClient } = renderQueryHook(() =>
      useApiQuery<typeof YEARS>(["years"], "/api/years", "fetch years"),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryData(["years"])).toEqual(YEARS);
  });

  it("does not fetch when enabled is false", () => {
    const { result } = renderQueryHook(() =>
      useApiQuery(["years"], "/api/years", "fetch years", { enabled: false }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.fetchStatus).toBe("idle");
  });

  it("surfaces the apiError on failure", async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { error: { message: "nope" } }));

    const { result } = renderQueryHook(() =>
      useApiQuery(["team", "t1"], "/api/team/t1", "fetch team"),
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Failed to fetch team (404): nope");
  });

  it.each([401, 403])("is not retried on a %i by the app's QueryClient", async (status) => {
    fetchMock.mockResolvedValue(jsonResponse(status, { error: { message: "Sign in", code: "SIGN_IN_REQUIRED" } }));
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(
      () => useApiQuery(["userStats"], "/api/user-statistics/u1/y1", "fetch user stats"),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("retryApiQuery", () => {
  it.each([401, 403])("never retries a %i", (status) => {
    expect(retryApiQuery(0, new AppError("no", status))).toBe(false);
  });

  it("retries other failures up to 3 times", () => {
    const serverError = new AppError("down", 500);
    expect(retryApiQuery(0, serverError)).toBe(true);
    expect(retryApiQuery(2, serverError)).toBe(true);
    expect(retryApiQuery(3, serverError)).toBe(false);
    expect(retryApiQuery(0, new Error("network"))).toBe(true);
  });
});
