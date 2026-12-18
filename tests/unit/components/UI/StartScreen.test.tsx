import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import type { Middleware } from "@reduxjs/toolkit";
import { createAppStore, tournamentActions } from "@/store";
import type { RootState } from "@/store";
import { buildLeague } from "@/tests/factories";
import type { ConferenceMap } from "@/models";

// Pins what the start screen tells the store while a game is set up: which year it picks and
// which configuring actions it dispatches, in order, on first load, on a year change and when a
// finished game clears the tournament year (restart).

const STATS: Record<string, ConferenceMap> = {
  y1: buildLeague().teamStats,
  y2: buildLeague().teamStats,
};

// A tiny stand-in for the query cache: a hook returns data only once the test has "loaded" its
// key, so the screen sees data arrive after it mounts, as with the real queries.
const cache = vi.hoisted(() => {
  const loaded = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  return {
    loaded,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    load: (...keys: string[]) => {
      keys.forEach((key) => loaded.add(key));
      version += 1;
      listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("@/src/hooks", async () => {
  const { useSyncExternalStore } = await import("react");
  const useLoaded = (key: string) => {
    useSyncExternalStore(cache.subscribe, cache.version);
    return cache.loaded.has(key);
  };
  return {
    useYears: () => {
      const ready = useLoaded("years");
      return {
        data: ready
          ? [
              { id: "y1", year: 2024 },
              { id: "y2", year: 2025 },
            ]
          : undefined,
        isLoading: !ready,
      };
    },
    useTournamentScoringRules: () => ({ data: { tournamentScoringRuleId: "r1" }, isLoading: false }),
    useTeamStatistics: (yearId: string) => {
      const ready = useLoaded(`stats:${yearId}`);
      return { data: ready ? STATS[yearId] : undefined, isLoading: !!yearId && !ready };
    },
  };
});

vi.mock("@/src/components/UI", () => ({
  StartButton: ({ yearId }: { yearId: string }) => <div data-testid="start-year">{yearId}</div>,
  SelectField: ({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) => (
    <select aria-label="year" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      <option value="y1">2024</option>
      <option value="y2">2025</option>
    </select>
  ),
}));

import { StartScreen } from "@/src/components/UI/StartScreen";

const WATCHED = new Set([
  "appState/loadingStarted",
  "appState/loadingComplete",
  "teamStats/addToStateFromDB",
  "teamStats/addConferenceArrays",
  "teamSchedule/teamScheduleConfig",
  "regularSeasonRecords/regularSeasonRecordConfig",
]);

const load = (...keys: string[]) => act(() => cache.load(...keys));

function setup(tournamentYearId = "") {
  const actions: string[] = [];
  const recorder: Middleware<object, RootState> = () => (next) => (action) => {
    const type = (action as { type: string }).type;
    if (WATCHED.has(type)) actions.push(type);
    return next(action);
  };
  const store = createAppStore({ extraMiddleware: [recorder] });
  if (tournamentYearId) store.dispatch(tournamentActions.setYearId(tournamentYearId));
  render(
    <Provider store={store}>
      <StartScreen />
    </Provider>,
  );
  return { store, actions };
}

const CONFIGURE = [
  "teamStats/addToStateFromDB",
  "teamStats/addConferenceArrays",
  "teamSchedule/teamScheduleConfig",
  "regularSeasonRecords/regularSeasonRecordConfig",
  "appState/loadingComplete",
];

afterEach(() => {
  cleanup();
  cache.loaded.clear();
});

describe("StartScreen", () => {
  it("on first load picks the latest year and configures it once", () => {
    const { actions } = setup();
    load("years");
    expect(screen.getByTestId("start-year")).toHaveTextContent("y2");
    load("stats:y2");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });

  it("picks the latest year when the years are already loaded", () => {
    cache.loaded.add("years");
    cache.loaded.add("stats:y2");
    const { actions } = setup();
    expect(screen.getByTestId("start-year")).toHaveTextContent("y2");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });

  it("configures the year the player picks", () => {
    const { actions } = setup();
    load("years", "stats:y2");
    actions.length = 0;
    fireEvent.change(screen.getByLabelText("year"), { target: { value: "y1" } });
    expect(screen.getByTestId("start-year")).toHaveTextContent("y1");
    load("stats:y1");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });

  it("starts again from the latest year when the tournament year clears", () => {
    const { store, actions } = setup("y1");
    load("years", "stats:y1");
    expect(screen.getByTestId("start-year")).toHaveTextContent("y1");
    expect(actions).toEqual(CONFIGURE);
    actions.length = 0;
    act(() => {
      store.dispatch(tournamentActions.restartGame());
    });
    expect(screen.getByTestId("start-year")).toHaveTextContent("y2");
    load("stats:y2");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });

  it("lets the player pick another year after a restart set the tournament year", () => {
    // useRestartTheGame sets the tournament year to the latest year while the start screen shows.
    const { actions } = setup("y2");
    load("years", "stats:y2");
    actions.length = 0;
    fireEvent.change(screen.getByLabelText("year"), { target: { value: "y1" } });
    expect(screen.getByTestId("start-year")).toHaveTextContent("y1");
    load("stats:y1");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });
});
