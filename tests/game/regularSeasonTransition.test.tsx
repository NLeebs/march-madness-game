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
const DEACTIVATE = appStateActions.deactivateTransition().type;

function mountRegularSeason() {
  const { middleware, actions } = recordActions();
  const store = createFastStore({ extraMiddleware: [middleware] });
  store.dispatch(appStateActions.activateTransition());
  const view = renderWithStore(<RegularSeason teamStats={{}} />, store);
  const deactivations = () => actions.filter((a) => a.type === DEACTIVATE).length;
  return { store, view, deactivations };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RegularSeason transition timer", () => {
  it("ends the transition once after the fade, though StrictMode runs the effect twice", async () => {
    const { store, deactivations } = mountRegularSeason();
    expect(store.getState().appState.transition).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FADE_MS);
    });
    expect(deactivations()).toBe(1);
    expect(store.getState().appState.transition).toBe(false);
  });

  it("dispatches nothing when unmounted before the fade ends", async () => {
    const { view, deactivations } = mountRegularSeason();
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FADE_MS);
    });
    expect(deactivations()).toBe(0);
  });
});
