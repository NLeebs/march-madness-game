import { vi } from "vitest";

/**
 * Sets the window's width for `innerWidth` and for `matchMedia`, which jsdom doesn't have.
 * It answers `(min-width: Npx)`, and no to anything else (framer-motion asks for
 * prefers-reduced-motion, through the old addListener). It fires no events: dispatch a
 * `resize` for code that listens. Undo with `vi.unstubAllGlobals()`.
 */
export function setWindowWidth(width: number): void {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", (query: string) => {
    const minWidth = /^\(min-width: (\d+)px\)$/.exec(query)?.[1];
    return {
      media: query,
      matches: minWidth !== undefined && width >= Number(minWidth),
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });
}

/** iOS Safari's pinch zoom: `innerWidth` shrinks, media queries don't change, no resize fires. */
export function pinchZoomTo(innerWidth: number): void {
  vi.stubGlobal("innerWidth", innerWidth);
}
