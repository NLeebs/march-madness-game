import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRethrowPlaySeasonError } from "@/src/hooks/usePlaySeason";
import { AppError, RateLimitError } from "@/utils/errorHandling";

/** A QueryClient whose latest playSeason mutation failed with `error`. */
async function clientWithFailedSeason(error: Error): Promise<QueryClient> {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationKey: ["playSeason"],
    mutationFn: () => Promise.reject(error),
  });
  await mutation.execute(undefined).catch(() => {});
  return queryClient;
}

function renderRethrow(queryClient: QueryClient) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRethrowPlaySeasonError(), { wrapper });
}

describe("useRethrowPlaySeasonError", () => {
  it("does not throw for a rate-limit error", async () => {
    const queryClient = await clientWithFailedSeason(new RateLimitError(30, "minute"));

    expect(() => renderRethrow(queryClient)).not.toThrow();
  });

  it("still throws any other failed season request", async () => {
    const queryClient = await clientWithFailedSeason(new AppError("x", 500));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => renderRethrow(queryClient)).toThrow("x");
    } finally {
      quiet.mockRestore();
    }
  });
});
