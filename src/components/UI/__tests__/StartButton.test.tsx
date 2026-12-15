import "@testing-library/jest-dom";
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, useSelector } from "react-redux";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "@/src/components/Context/AuthProvider";
import { GameErrorBoundary } from "@/src/components/General/GameErrorBoundary";
import {
  appStateActions,
  isStartPhase,
  regularSeasonRecordActions,
  teamScheduleActions,
  teamStatsActions,
  tournamentActions,
  tournamentPlayersPicksActions,
  uiStateActions,
} from "@/store";
import type { AppStore, RootState } from "@/store";
import { compactSeason, expandSeason } from "@/src/functions/regularSeason/seasonWire";
import { simulateSeason } from "@/src/functions/regularSeason/simulateSeason";
import type { PlaySeasonResult } from "@/application/useCases/season/PlaySeason";
import { buildLeague, configureStoreForLeague } from "@/tests/factories";
import { createFastStore } from "@/tests/game/helpers/fastStore";
import { mulberry32 } from "@/tests/game/helpers/rng";
import { GAME_TEST_TIMEOUT } from "@/tests/game/helpers/timeout";
import { TIMER_BETWEEN_APP_STATES } from "@/src/constants";

vi.mock("@/src/utils/crashReporting", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/src/utils/crashReporting")>();
  return { ...actual, reportCrash: vi.fn() };
});

vi.mock("sonner", () => ({ toast: vi.fn() }));

import { toast } from "sonner";
import { reportCrash } from "@/src/utils/crashReporting";
import {
  useRecoverFromSeasonRateLimit,
  useRethrowPlaySeasonError,
} from "@/src/hooks/usePlaySeason";
import { StartButton } from "../StartButton";

const YEAR_ID = "11111111-1111-4111-8111-111111111111";

const league = buildLeague();
const wire = compactSeason(simulateSeason(league.teamStats, mulberry32(3)));
const RESULT: PlaySeasonResult = { ...wire, yearId: YEAR_ID, fieldToken: "test-token" };

function leagueStore(): AppStore {
  const store = createFastStore();
  configureStoreForLeague(store, league);
  return store;
}

/**
 * Mounts StartButton while `showButton` (and, with `followAppState`, only while
 * the store is on the start screen, as App does); the season-error hooks stay
 * mounted, as in App.
 */
function Harness({ showButton, followAppState }: { showButton: boolean; followAppState: boolean }) {
  useRethrowPlaySeasonError();
  useRecoverFromSeasonRateLimit();
  const startScreen = useSelector((state: RootState) => isStartPhase(state.appState.phase));
  const visible = showButton && (!followAppState || startScreen);
  return visible ? <StartButton yearId={YEAR_ID} tournamentScoringRuleId="rules" /> : null;
}

function renderButton(store: AppStore, { followAppState = false } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const authValue = { user: null, loading: false } as unknown as null;
  const ui = (showButton: boolean) => (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider value={authValue}>
          <GameErrorBoundary>
            <Harness showButton={showButton} followAppState={followAppState} />
          </GameErrorBoundary>
        </AuthContext.Provider>
      </QueryClientProvider>
    </Provider>
  );
  const view = render(ui(true));
  return {
    ...view,
    hideButton: () => view.rerender(ui(false)),
    showButton: () => view.rerender(ui(true)),
  };
}

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const errorBody = {
  success: false,
  error: {
    message: "Failed to load team stats: timeout",
    code: "UNKNOWN_ERROR",
    statusCode: 500,
    timestamp: "2026-11-20T00:00:00.000Z",
    path: "/api/season",
  },
};

let fetchMock: ReturnType<typeof vi.fn>;
let windowWidth: number;

/**
 * jsdom has no matchMedia: answers `(min-width: Npx)` from `windowWidth`, and no to anything
 * else (framer-motion asks for prefers-reduced-motion, through the old addListener).
 */
function matchMediaStub(query: string) {
  const minWidth = /^\(min-width: (\d+)px\)$/.exec(query)?.[1];
  return {
    matches: minWidth !== undefined && windowWidth >= Number(minWidth),
    addListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  windowWidth = 1440;
  vi.stubGlobal("matchMedia", matchMediaStub);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const startButton = () => screen.getByRole("button", { name: "Start the game" });

describe("StartButton", () => {
  it(
    "Start posts the yearId to /api/season and stores the season and token",
    async () => {
      const store = leagueStore();
      fetchMock.mockResolvedValue(jsonResponse(200, RESULT));
      renderButton(store);

      fireEvent.click(startButton());

      // the start screen starts fading out with the request, as before
      expect(store.getState().appState.phase).toBe("startExit");
      await waitFor(() => expect(store.getState().regularSeasonRecords.season).not.toBeNull());
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("/api/season");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ yearId: YEAR_ID });

      const expanded = expandSeason(wire, league.teamStats);
      const state = store.getState();
      expect(state.regularSeasonRecords.season).toEqual({
        weeks: expanded.weeks,
        selection: wire.selection,
      });
      expect(state.tournament.fieldToken).toBe("test-token");
      const scheduled = Object.values(state.teamSchedule.teamSchedules).flat().length;
      expect(scheduled).toBe(expanded.schedule.length);
    },
    GAME_TEST_TIMEOUT
  );

  it(
    "a second Start click sends no second season request",
    async () => {
      const store = leagueStore();
      fetchMock.mockReturnValue(new Promise<Response>(() => {}));
      renderButton(store);

      fireEvent.click(startButton());
      fireEvent.click(startButton());
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
    GAME_TEST_TIMEOUT
  );

  it(
    "stores the season even when the start screen is gone before the response",
    async () => {
      const store = leagueStore();
      let respond: (r: Response) => void = () => {};
      fetchMock.mockReturnValue(new Promise<Response>((resolve) => (respond = resolve)));
      const { hideButton } = renderButton(store);

      fireEvent.click(startButton());
      hideButton();
      respond(jsonResponse(200, RESULT));

      await waitFor(() => expect(store.getState().regularSeasonRecords.season).not.toBeNull());
      expect(store.getState().tournament.fieldToken).toBe("test-token");
    },
    GAME_TEST_TIMEOUT
  );

  it(
    "a failed season request shows the crash screen and reports the crash",
    async () => {
      const store = leagueStore();
      fetchMock.mockResolvedValue(jsonResponse(500, errorBody));
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        renderButton(store);
        fireEvent.click(startButton());

        expect(
          await screen.findByRole("heading", { name: "Something went wrong" })
        ).toBeInTheDocument();
        expect(reportCrash).toHaveBeenCalledTimes(1);
        expect(reportCrash).toHaveBeenCalledWith(
          expect.objectContaining({
            statusCode: 500,
            message: "Failed to play season (500 UNKNOWN_ERROR): Failed to load team stats: timeout",
          }),
          expect.objectContaining({ boundary: "game" })
        );
        expect(store.getState().regularSeasonRecords.season).toBeNull();
      } finally {
        quiet.mockRestore();
      }
    },
    GAME_TEST_TIMEOUT
  );

  it(
    "a season request that fails after the start screen is gone still shows the crash screen",
    async () => {
      const store = leagueStore();
      let respond: (r: Response) => void = () => {};
      fetchMock.mockReturnValue(new Promise<Response>((resolve) => (respond = resolve)));
      const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const { hideButton } = renderButton(store);
        fireEvent.click(startButton());
        hideButton();
        respond(jsonResponse(500, errorBody));

        expect(
          await screen.findByRole("heading", { name: "Something went wrong" })
        ).toBeInTheDocument();
        expect(reportCrash).toHaveBeenCalledTimes(1);
      } finally {
        quiet.mockRestore();
      }
    },
    GAME_TEST_TIMEOUT
  );

  it(
    "Play Again: after a restart the next Start requests and stores a fresh season",
    async () => {
      const store = leagueStore();
      const wireB = compactSeason(simulateSeason(league.teamStats, mulberry32(4)));
      const resultB: PlaySeasonResult = { ...wireB, yearId: YEAR_ID, fieldToken: "token-b" };
      fetchMock
        .mockResolvedValueOnce(jsonResponse(200, RESULT))
        .mockResolvedValueOnce(jsonResponse(200, resultB));
      const { hideButton, showButton } = renderButton(store);

      fireEvent.click(startButton());
      await waitFor(() => expect(store.getState().tournament.fieldToken).toBe("test-token"));

      // The restart (useRestartTheGame's resets), then the start screen loads the league again.
      hideButton();
      store.dispatch(appStateActions.restartGame());
      store.dispatch(uiStateActions.restartGame());
      store.dispatch(teamScheduleActions.restartGame());
      store.dispatch(regularSeasonRecordActions.restartGame());
      store.dispatch(tournamentPlayersPicksActions.restartGame());
      store.dispatch(tournamentActions.restartGame());
      store.dispatch(teamStatsActions.restartGame());
      expect(store.getState().regularSeasonRecords.season).toBeNull();
      expect(store.getState().tournament.fieldToken).toBe("");
      configureStoreForLeague(store, league);
      showButton();

      fireEvent.click(startButton());
      await waitFor(() => expect(store.getState().tournament.fieldToken).toBe("token-b"));

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toBe("/api/season");
      expect(store.getState().regularSeasonRecords.season?.weeks).toEqual(
        expandSeason(wireB, league.teamStats).weeks
      );
      // one season's schedule, not two stacked
      const scheduled = Object.values(store.getState().teamSchedule.teamSchedules).flat().length;
      expect(scheduled).toBe(expandSeason(wireB, league.teamStats).schedule.length);
      expect(screen.queryByRole("heading", { name: "Something went wrong" })).toBeNull();
      expect(reportCrash).not.toHaveBeenCalled();
    },
    GAME_TEST_TIMEOUT
  );

  describe("at the window's width", () => {
    const ball = () => startButton().querySelector("svg")!;

    it.each([
      [639, "300"],
      [640, "400"],
    ])("at %ipx the ball is %s", (width, size) => {
      windowWidth = width;
      renderButton(leagueStore());
      expect(ball().getAttribute("width")).toBe(size);
    });

    it.each([
      [1023, false],
      [1024, true],
    ])("at %ipx the ball follows the mouse: %s", (width, follows) => {
      windowWidth = width;
      renderButton(leagueStore());
      const wrapper = ball().parentElement!;
      const still = wrapper.style.transform;
      expect(still).toBe("rotate(deg)");

      // straight below the window's center
      fireEvent.mouseMove(window, {
        clientX: window.innerWidth / 2,
        clientY: window.innerHeight,
      });
      expect(wrapper.style.transform).toBe(follows ? "rotate(90deg)" : still);
    });
  });

  describe("a rate-limited season request (429)", () => {
    const rateLimited = () =>
      jsonResponse(429, {
        success: false,
        error: {
          message: "Too many requests, please try again later",
          code: "RATE_LIMIT_EXCEEDED",
          statusCode: 429,
          details: { retryAfterSeconds: 30, window: "minute" },
        },
      });
    const MESSAGE = "Too many games from your network. Try again in a minute.";
    const BACK_ON_START = { phase: "start", currentRound: null, loading: false };
    const TRANSITION_MS = TIMER_BETWEEN_APP_STATES * 1000;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it(
      "before the transition ends: stays on the start screen with one toast, and Start works again",
      async () => {
        const store = leagueStore();
        fetchMock.mockResolvedValueOnce(rateLimited());
        renderButton(store);

        fireEvent.click(startButton());
        await vi.advanceTimersByTimeAsync(TRANSITION_MS / 2);
        expect(toast).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(TRANSITION_MS);

        expect(store.getState().appState).toEqual(BACK_ON_START);
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast).toHaveBeenCalledWith(MESSAGE);
        expect(screen.queryByRole("heading", { name: "Something went wrong" })).toBeNull();
        expect(reportCrash).not.toHaveBeenCalled();

        fetchMock.mockResolvedValueOnce(jsonResponse(200, RESULT));
        fireEvent.click(startButton());
        await vi.advanceTimersByTimeAsync(TRANSITION_MS * 2);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(store.getState().appState.phase).toBe("seasonEnter");
        expect(store.getState().tournament.fieldToken).toBe("test-token");
        expect(toast).toHaveBeenCalledTimes(1);
      },
      GAME_TEST_TIMEOUT
    );

    it(
      "after the start screen is gone: returns to the start screen with one toast and no crash",
      async () => {
        const store = leagueStore();
        let respond: (r: Response) => void = () => {};
        fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (respond = resolve)));
        const { hideButton } = renderButton(store);

        fireEvent.click(startButton());
        await vi.advanceTimersByTimeAsync(TRANSITION_MS * 2);
        expect(store.getState().appState.phase).toBe("seasonEnter");
        hideButton();

        respond(rateLimited());
        await vi.advanceTimersByTimeAsync(50);

        expect(store.getState().appState).toEqual(BACK_ON_START);
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast).toHaveBeenCalledWith(MESSAGE);
        expect(screen.queryByRole("heading", { name: "Something went wrong" })).toBeNull();
        expect(reportCrash).not.toHaveBeenCalled();
      },
      GAME_TEST_TIMEOUT
    );

    /** Two rate-limited clicks: the second during the first's transition. */
    async function clickTwiceRateLimited(secondResponseAtMs: number) {
      const store = leagueStore();
      let respondSecond: (r: Response) => void = () => {};
      fetchMock
        .mockResolvedValueOnce(rateLimited())
        .mockReturnValueOnce(new Promise<Response>((resolve) => (respondSecond = resolve)));
      renderButton(store, { followAppState: true });

      // t=0 click 1; its 429 comes back at once
      fireEvent.click(startButton());
      await vi.advanceTimersByTimeAsync(TRANSITION_MS / 2);
      expect(store.getState().appState.phase).toBe("start");
      // t=T/2 click 2, inside click 1's transition delay
      fireEvent.click(startButton());
      await vi.advanceTimersByTimeAsync(secondResponseAtMs - TRANSITION_MS / 2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      respondSecond(rateLimited());
      await vi.advanceTimersByTimeAsync(TRANSITION_MS * 2);
      return store;
    }

    function expectBackOnStartScreen(store: AppStore) {
      expect(store.getState().appState).toEqual(BACK_ON_START);
      expect(toast).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("heading", { name: "Something went wrong" })).toBeNull();
      expect(reportCrash).not.toHaveBeenCalled();
      expect(startButton()).toBeInTheDocument();
    }

    it(
      "a second click during the first's transition that is also rate-limited ends on the start screen",
      async () => {
        // request 2's 429 arrives before click 1's delay ends
        expectBackOnStartScreen(await clickTwiceRateLimited(TRANSITION_MS * 0.7));
      },
      GAME_TEST_TIMEOUT
    );

    it(
      "a second click whose 429 arrives after the first click's delay ends still ends on the start screen",
      async () => {
        // click 1's delay ends at T; request 2's 429 at 1.2T; click 2's delay ends at 1.5T
        expectBackOnStartScreen(await clickTwiceRateLimited(TRANSITION_MS * 1.2));
      },
      GAME_TEST_TIMEOUT
    );
  });
});
