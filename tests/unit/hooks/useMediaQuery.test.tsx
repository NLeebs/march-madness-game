import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useMediaQuery } from "@/src/hooks/useMediaQuery";

type Listener = (event: { matches: boolean }) => void;

/** A media query list with the modern listener methods, or only the old ones (Safari 13 and older). */
function stubMatchMedia(api: "modern" | "old", initial = false) {
  const listeners = new Set<Listener>();
  const add = (listener: Listener) => void listeners.add(listener);
  const remove = (listener: Listener) => void listeners.delete(listener);
  const methods =
    api === "modern"
      ? {
          addEventListener: (_type: string, listener: Listener) => add(listener),
          removeEventListener: (_type: string, listener: Listener) => remove(listener),
        }
      : { addListener: add, removeListener: remove };
  // Like a real MediaQueryList, `matches` reads the current state.
  let current = initial;
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return current;
    },
    ...methods,
  }));
  return {
    listeners,
    change: (matches: boolean) =>
      act(() => {
        current = matches;
        listeners.forEach((listener) => listener({ matches }));
      }),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useMediaQuery", () => {
  it.each(["modern", "old"] as const)("follows the query with the %s listener methods", (api) => {
    const media = stubMatchMedia(api);
    const { result, unmount } = renderHook(() => useMediaQuery("(min-width: 640px)"));
    expect(result.current).toBe(false);
    media.change(true);
    expect(result.current).toBe(true);
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it("starts true when the query already matches", () => {
    stubMatchMedia("modern", true);
    const { result } = renderHook(() => useMediaQuery("(min-width: 640px)"));
    expect(result.current).toBe(true);
  });
});
