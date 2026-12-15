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

// The width at the last resize, kept while anything is subscribed. Reading innerWidth on every
// render would pick up iOS Safari's pinch zoom, which shrinks it without firing a resize.
let measuredWidth: number | null = null;

function handleResize() {
  measuredWidth = measureWidth();
  callbacks.forEach((callback) => callback());
}

function subscribe(callback: () => void): () => void {
  if (callbacks.size === 0) {
    measuredWidth = measureWidth();
    window.addEventListener("resize", handleResize);
  }
  callbacks.add(callback);
  return () => {
    callbacks.delete(callback);
    if (callbacks.size === 0) {
      measuredWidth = null;
      window.removeEventListener("resize", handleResize);
    }
  };
}

function measureWidth(): number {
  const passed = BRACKET_BREAK_POINTS.find((breakPoint) => window.innerWidth > breakPoint);
  return passed === undefined ? 0 : passed + 1;
}

const getWidth = () => measuredWidth ?? measureWidth();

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
