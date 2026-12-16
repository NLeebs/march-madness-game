# Screen width out of Redux (finding 13)

Status: approved 2026-12-15. Size: small change, one PR from `main` (`refactor/screen-width`).

## Why

Every resize event puts the window width in Redux, which re-renders about 50 bracket pieces per pixel dragged. They only need to know which breakpoints the width has passed. `screenHeight` is stored too, and nothing reads it.

## Goals and non-goals

- Goal: the bracket re-renders on a resize only when a breakpoint is crossed.
- Goal: no window size in the store.
- Non-goal: any visible change. 2350px still takes the narrow layout.
- Non-goal: changing the layout functions in `src/functions/tournament/layout/`.

## Design

- `useBracketWidth()` (`src/hooks/`) reads the width from `min-width` media queries through `useSyncExternalStore` and one shared resize listener. It does not use `window.innerWidth`, which iOS Safari shrinks during a pinch zoom. It returns the same number for every width between two breakpoints: the narrowest whole width that lays out the same way. It is correct on the first render. `Tournament`, `TournamentRound`, `RoundSelectButton` and `RoundSelectBackButton` use it.
- `StartButton` uses `useMediaQuery` with `min-width` for its 640px and 1024px checks. It starts small and corrects itself after mounting, as today.
- `screenWidth`, `screenHeight`, the `screenSize` action and `App`'s resize listener are removed.

## Approaches

1. **A hook that changes only at breakpoints (picked).** The tested layout functions stay as they are.
2. `useMediaQuery` everywhere. It is `false` on first render, so a wide bracket would briefly draw narrow, and each piece would need about six queries.
3. Tailwind breakpoints. The layout also depends on the selected round and feeds framer-motion animations, so CSS can't replace most of it.

## Testing

- New hook tests, written first: both sides of every breakpoint, no re-render within a range, listener cleanup.
- Render tests set the window width instead of dispatching; the snapshots pass unchanged (never `-u`).
- `e2e/resize.spec.ts` confirms a resize from the window's width instead of the store, then compares the layout as before.
- Full vitest, lint, `tsc`, build and e2e runs pass.

## Docs in the same PR

`docs/DIAGNOSIS.md` (finding 13 fixed).
