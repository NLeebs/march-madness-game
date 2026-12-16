# Screen Width Out of Redux Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The bracket re-renders on a resize only when a breakpoint is crossed, and no window size lives in the store.

**Architecture:** A `useBracketWidth()` hook (`useSyncExternalStore`, one shared resize listener) replaces the Redux width in the four bracket components. `StartButton` uses the existing `useMediaQuery`. Then the Redux fields, action and `App` listener go.

**Tech Stack:** React 18, Next.js 14, Redux Toolkit, vitest + testing-library (jsdom), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-screen-width-design.md`

## Global Constraints

- No visible change; 2350px takes the narrow layout.
- `src/functions/tournament/layout/` is not changed.
- Snapshots pass unchanged: never run vitest with `-u`.
- No `any`, `as any` or `@ts-ignore`.

## Review Focus

- A bracket mounted on a wide window draws wide on its first render, with no narrow frame (Task 1).
- The window is resized while no bracket is mounted: the next mount uses the new width (Task 1).
- Widening past 2350 with a later round selected selects round 1 (Task 2).
- StrictMode's double subscribe leaves no listener behind (Task 1).
- Exactly 640px and 1024px count as large on the start screen, unlike the bracket's breakpoints (Task 3).

---

### Task 1: `useBracketWidth`

**Files:**
- Create: `src/hooks/useBracketWidth.ts`; export from `src/hooks/index.ts`
- Test: `tests/unit/hooks/useBracketWidth.test.tsx`

**Interfaces:**
- Produces: `useBracketWidth(): number`. For a window width `w` it returns `bp + 1` for the largest `bp` with `w > bp`, or `0` if there is none. The `bp` values are `MEDIUM`, `LARGE`, `XL_LARGE`, `XXL_LARGE`, `XXXL_LARGE` and `TOURNAMENT_BREAK_POINT` from `@/src/constants`.

- [ ] **Step 1: Write the failing tests.** Set the width with `vi.stubGlobal("innerWidth", w)` and, inside `act`, dispatch `new Event("resize")` on `window`. Use `renderHook`.
  - "returns one number per range": `[390, 0], [768, 0], [769, 769], [1024, 769], [1025, 1025], [1400, 1025], [1401, 1401], [1700, 1401], [1701, 1701], [2040, 1701], [2041, 2041], [2350, 2041], [2351, 2351], [2560, 2351]`.
  - "is right on the first render": at 2400, the first value recorded during render is `2351`.
  - "re-renders only when a breakpoint is crossed": count renders at 1100; resizing to 1200 and 1400 adds none; 1401 adds at least one and returns `1401`.
  - "shares one listener and removes it with the last user": spy on `window.addEventListener` / `removeEventListener`, counting `"resize"` calls. Two hooks mounted: 1 add. First unmounted: 0 removes. Second unmounted: 1 remove.
  - "leaves no listener behind under StrictMode": render with `wrapper: StrictMode`, unmount; adds equal removes.
  - "sees a resize that happened while nothing was mounted": mount at 390, unmount, set 2400, mount: `2351`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/hooks/useBracketWidth.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the hook.** A module-level `Set` of callbacks sits behind one `resize` listener, so every piece updates in one pass. The server snapshot is `0`.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor: add useBracketWidth`.

### Task 2: Bracket components use the hook

**Files:**
- Modify: `src/components/Tournament/{Tournament,TournamentRound,RoundSelectButton,RoundSelectBackButton}.tsx`
- Test: `tests/unit/components/Tournament/bracketRender.test.tsx`

**Interfaces:**
- Consumes: `useBracketWidth(): number`

- [ ] **Step 1: Change the tests.** Add `setWindowWidth(w)`, which stubs `innerWidth`, and unstub it after each test. `setView` calls it instead of dispatching `screenSize`. The "across the break point" test calls it and dispatches `resize` inside its `act`. Add two tests:
  - "widening past 2350 selects round 1": mount at 1440 with "elite eight" selected, resize to 2351; `store.getState().uiState.selectedRound` is `1`.
  - "a resize within a range renders nothing": wrap `<Tournament />` in a `React.Profiler`; 1440 to 1500 adds no `onRender` calls, and 1701 adds at least one.
- [ ] **Step 2: Run** `npx vitest run tests/unit/components/Tournament/bracketRender.test.tsx`. Expected: FAIL (the components still read the store, so the width is 0).
- [ ] **Step 3: In each component** replace the `screenWidth` selector with `const screenWidth = useBracketWidth();`. Nothing else changes.
- [ ] **Step 4: Run it again.** Expected: PASS, with no snapshot written or updated.
- [ ] **Step 5: Commit** `refactor: size the bracket from useBracketWidth`.

### Task 3: Start button uses `useMediaQuery`

**Files:**
- Modify: `src/components/UI/StartButton.tsx`
- Test: `src/components/UI/__tests__/StartButton.test.tsx`

- [ ] **Step 1: Write the failing tests.** jsdom has no `matchMedia`: stub one in `beforeEach` that evaluates `(min-width: Npx)` against a `windowWidth` variable (default 1440).
  - "the ball is 300 at 639px and 400 at 640px": assert the size `BasketballSVG` renders.
  - "the ball follows the mouse from 1024px, not at 1023px": fire `mousemove` on `window`; the ball wrapper's `transform` changes at 1024 and stays `rotate(deg)` at 1023.
- [ ] **Step 2: Run** `npx vitest run src/components/UI/__tests__/StartButton.test.tsx`. Expected: the 640 and 1024 cases FAIL.
- [ ] **Step 3: Implement.** Use `` useMediaQuery(`(min-width: ${SMALL_BREAK_POINT}px)`) `` for the ball size and the same with `LARGE_BREAK_POINT` for the mouse effect, whose dependency becomes that boolean.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `refactor: size the start button from media queries`.

### Task 4: Remove the window size from Redux

**Files:**
- Modify: `store/uiStateSlice.ts`, `src/components/App.tsx`, `e2e/resize.spec.ts`, `docs/DIAGNOSIS.md`
- Test: `tests/unit/store/uiStateSlice.test.ts`

- [ ] **Step 1: Change the slice test** to "initial uiState holds no window size", expecting exactly `{ isRecapDialogOpen: false, selectedRound: 1 }`. Run it. Expected: FAIL.
- [ ] **Step 2: Remove** `screenWidth`, `screenHeight`, `ScreenSizePayload` and `screenSize` from the slice, and the resize effect with its unused imports from `App.tsx`. Run the test. Expected: PASS.
- [ ] **Step 3: Update `e2e/resize.spec.ts`.** `resizeAndCompare` polls `page.evaluate(() => window.innerWidth)` instead of the store, with the same timeouts. `stablePart` drops its two `delete` lines. Update the comments that mention `screenWidth` or the window size in the state.
- [ ] **Step 4: Mark finding 13 fixed** in `docs/DIAGNOSIS.md`, in the style of its neighbours.
- [ ] **Step 5: Check for leftovers.** `git grep -nE "screenSize|screenHeight|uiState\.screenWidth" -- src store app tests e2e` prints nothing.
- [ ] **Step 6: Run everything.** `npx vitest run`, `npm run lint`, `npm run build`, `npx tsc --noEmit`, then `npm run e2e` with nothing listening on port 3100. Expected: all pass.
- [ ] **Step 7: Prove the resize test still catches a missed resize.** Temporarily make the hook's `subscribe` do nothing, run `npx playwright test e2e/resize.spec.ts`, and confirm it fails on the layout comparison. Revert and confirm `git diff` is clean of it.
- [ ] **Step 8: Commit** `refactor: remove the window size from Redux`.
