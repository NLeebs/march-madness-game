import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { appStateActions } from "@/store";
import { createFastStore } from "./helpers/fastStore";
import { recordActions, renderWithStore } from "./helpers/renderWithStore";
import { RegularSeason } from "@/src/components/RegularSeason/RegularSeason";
import { TIMER_TRIGGER_FADE } from "@/src/constants";

// Only RegularSeason's own transition timer is under test: the conference tables
// and the season replay are stubbed.
vi.mock("@/src/components", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/components")>()),
  ConferenceGroups: () => null,
  PlayRegularSeasonGames: () => null,
  SelectionSunday: () => null,
}));

const FADE_MS = TIMER_TRIGGER_FADE * 1000;
const REGULAR_SEASON = appStateActions.activateRegularSeason().type;

function mountRegularSeason() {
  const { middleware, actions } = recordActions();
  const store = createFastStore({ extraMiddleware: [middleware] });
  store.dispatch(appStateActions.activateStartExit());
  store.dispatch(appStateActions.activateSeasonEnter());
  const mount = () => renderWithStore(<RegularSeason teamStats={{}} />, store);
  const view = mount();
  const fadesEnded = () => actions.filter((a) => a.type === REGULAR_SEASON).length;
  return { store, view, mount, fadesEnded };
}

async function advanceFade() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(FADE_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RegularSeason fade-in timer", () => {
  it("starts the regular season once after the fade, though StrictMode runs the effect twice", async () => {
    const { store, fadesEnded } = mountRegularSeason();
    expect(store.getState().appState.phase).toBe("seasonEnter");
    await advanceFade();
    expect(fadesEnded()).toBe(1);
    expect(store.getState().appState.phase).toBe("regularSeason");
  });

  it("dispatches nothing when unmounted before the fade ends", async () => {
    const { view, fadesEnded } = mountRegularSeason();
    view.unmount();
    await advanceFade();
    expect(fadesEnded()).toBe(0);
  });

  // The page mounts again with the same store (Dashboard -> Home mid-season), so the timer runs again.
  it.each(["regularSeason", "selectionSunday"] as const)("a remount in %s stays there", async (phase) => {
    const { store, view, mount } = mountRegularSeason();
    await advanceFade();
    view.unmount();
    if (phase === "selectionSunday") store.dispatch(appStateActions.activateSelectionSunday());
    expect(store.getState().appState.phase).toBe(phase);
    mount();
    expect(store.getState().appState.phase).toBe(phase);
    await advanceFade();
    expect(store.getState().appState.phase).toBe(phase);
  });

  // AnimatePresence keeps the season mounted while it fades out, so its timer still fires.
  it("stays on the start screen when a 429 lands before the fade ends", async () => {
    const { store, fadesEnded } = mountRegularSeason();
    await act(async () => {
      store.dispatch(appStateActions.activateStartScreen());
    });
    await advanceFade();
    expect(fadesEnded()).toBe(1);
    expect(store.getState().appState.phase).toBe("start");
  });
});
