import { useSyncExternalStore } from "react";
import {
  LARGE_BREAK_POINT,
  MEDIUM_BREAK_POINT,
  TOURNAMENT_BREAK_POINT,
  XL_LARGE_BREAK_POINT,
  XXL_LARGE_BREAK_POINT,
  XXXL_LARGE_BREAK_POINT,
} from "@/src/constants";

/** Every width the bracket's layout compares against, widest first. */
const BRACKET_BREAK_POINTS = [
  TOURNAMENT_BREAK_POINT,
  XXXL_LARGE_BREAK_POINT,
  XXL_LARGE_BREAK_POINT,
  XL_LARGE_BREAK_POINT,
  LARGE_BREAK_POINT,
  MEDIUM_BREAK_POINT,
];

// One resize listener for all the bracket's pieces, so they update in one pass.
const callbacks = new Set<() => void>();

function handleResize() {
  callbacks.forEach((callback) => callback());
}

function subscribe(callback: () => void): () => void {
  if (callbacks.size === 0) window.addEventListener("resize", handleResize);
  callbacks.add(callback);
  return () => {
    callbacks.delete(callback);
    if (callbacks.size === 0) window.removeEventListener("resize", handleResize);
  };
}

// Media queries, not innerWidth: iOS Safari's pinch zoom shrinks innerWidth, and a bracket
// measured while zoomed in would keep the narrow layout after zooming back out.
function getWidth(): number {
  const passed = BRACKET_BREAK_POINTS.find(
    (breakPoint) => window.matchMedia(`(min-width: ${breakPoint + 1}px)`).matches,
  );
  return passed === undefined ? 0 : passed + 1;
}

const getServerWidth = () => 0;

/**
 * The window width as far as the bracket's layout cares: the narrowest width that lays out
 * like the current one (0 below every breakpoint). It changes, and re-renders, only when a
 * resize crosses a breakpoint. A breakpoint the layout starts comparing against must be added
 * to BRACKET_BREAK_POINTS.
 */
export function useBracketWidth(): number {
  return useSyncExternalStore(subscribe, getWidth, getServerWidth);
}
