import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  y3: buildLeague().teamStats,
};

interface FakeSelectProps {
  value: string;
  options: { label: string; value: string }[];
  onValueChange: (value: string) => void;
}

// A tiny stand-in for the query cache: a hook returns data only once the test has "loaded" its
// key, so the screen sees data arrive after it mounts, as with the real queries.
const cache = vi.hoisted(() => {
  const loaded = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  return {
    loaded,
    /** The unfinished season, listed only by the tests that need it. */
    withUnfinished: false,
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
              { id: "y1", year: 2024, statsAsOf: "2024-03-17", isComplete: true },
              { id: "y2", year: 2025, statsAsOf: "2025-03-16", isComplete: true },
              ...(cache.withUnfinished
                ? [{ id: "y3", year: 2026, statsAsOf: "2026-01-04", isComplete: false }]
                : []),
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
  SelectField: ({ value, options, onValueChange }: FakeSelectProps) => (
    <select aria-label="year" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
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
  cache.withUnfinished = false;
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

  it("lets the player pick another year when the tournament year is already set", () => {
    const { actions } = setup("y2");
    load("years", "stats:y2");
    actions.length = 0;
    fireEvent.change(screen.getByLabelText("year"), { target: { value: "y1" } });
    expect(screen.getByTestId("start-year")).toHaveTextContent("y1");
    load("stats:y1");
    expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
  });

  describe("with an unfinished season on the list", () => {
    beforeEach(() => {
      cache.withUnfinished = true;
    });

    it("opens on the last complete one and says how current the unfinished one is", () => {
      setup();
      load("years");
      expect(screen.getByTestId("start-year")).toHaveTextContent("y2");
      expect(screen.getByRole("option", { name: "2025" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "2026 (stats as of Jan 4)" })).toBeInTheDocument();
    });

    it("lets the player pick the unfinished one", () => {
      const { actions } = setup();
      load("years", "stats:y2");
      actions.length = 0;
      fireEvent.change(screen.getByLabelText("year"), { target: { value: "y3" } });
      expect(screen.getByTestId("start-year")).toHaveTextContent("y3");
      load("stats:y3");
      expect(actions).toEqual(["appState/loadingStarted", ...CONFIGURE]);
    });

    it("keeps a tournament year that is already in the store", () => {
      setup("y3");
      load("years");
      expect(screen.getByTestId("start-year")).toHaveTextContent("y3");
    });
  });
});
