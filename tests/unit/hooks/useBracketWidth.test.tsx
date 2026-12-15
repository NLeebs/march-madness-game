import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useBracketWidth } from "@/src/hooks/useBracketWidth";

const setWidth = (width: number) => vi.stubGlobal("innerWidth", width);

const resizeTo = (width: number) =>
  act(() => {
    setWidth(width);
    window.dispatchEvent(new Event("resize"));
  });

/** Counts the resize listeners added to and removed from the window from now on. */
function spyOnResizeListeners() {
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const count = (calls: unknown[][]) => calls.filter(([type]) => type === "resize").length;
  return {
    added: () => count(add.mock.calls),
    removed: () => count(remove.mock.calls),
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useBracketWidth", () => {
  it.each([
    [390, 0],
    [768, 0],
    [769, 769],
    [1024, 769],
    [1025, 1025],
    [1400, 1025],
    [1401, 1401],
    [1700, 1401],
    [1701, 1701],
    [2040, 1701],
    [2041, 2041],
    [2350, 2041],
    [2351, 2351],
    [2560, 2351],
  ])("returns one number per range: %i -> %i", (width, expected) => {
    setWidth(width);
    const { result } = renderHook(() => useBracketWidth());
    expect(result.current).toBe(expected);
  });

  it("is right on the first render", () => {
    setWidth(2400);
    const rendered: number[] = [];
    renderHook(() => {
      rendered.push(useBracketWidth());
    });
    expect(rendered[0]).toBe(2351);
  });

  it("re-renders only when a breakpoint is crossed", () => {
    setWidth(1100);
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useBracketWidth();
    });
    const before = renders;

    resizeTo(1200);
    resizeTo(1400);
    expect(renders).toBe(before);

    resizeTo(1401);
    expect(renders).toBeGreaterThan(before);
    expect(result.current).toBe(1401);
  });

  // iOS Safari shrinks innerWidth during a pinch zoom and fires no resize.
  it("keeps its width when innerWidth changes without a resize", () => {
    setWidth(1180);
    const { result, rerender } = renderHook(() => useBracketWidth());
    setWidth(737);
    rerender();
    expect(result.current).toBe(1025);
    const { result: mountedLater } = renderHook(() => useBracketWidth());
    expect(mountedLater.current).toBe(1025);
    resizeTo(737);
    expect(result.current).toBe(0);
    expect(mountedLater.current).toBe(0);
  });

  it("shares one listener and removes it with the last user", () => {
    const listeners = spyOnResizeListeners();
    const first = renderHook(() => useBracketWidth());
    const second = renderHook(() => useBracketWidth());
    expect(listeners.added()).toBe(1);

    first.unmount();
    expect(listeners.removed()).toBe(0);

    second.unmount();
    expect(listeners.removed()).toBe(1);
  });

  it("leaves no listener behind under StrictMode", () => {
    const listeners = spyOnResizeListeners();
    const { unmount } = renderHook(() => useBracketWidth(), { wrapper: StrictMode });
    unmount();
    expect(listeners.added()).toBeGreaterThan(0);
    expect(listeners.removed()).toBe(listeners.added());
  });

  it("sees a resize that happened while nothing was mounted", () => {
    setWidth(390);
    renderHook(() => useBracketWidth()).unmount();
    setWidth(2400);
    const { result } = renderHook(() => useBracketWidth());
    expect(result.current).toBe(2351);
  });
});
