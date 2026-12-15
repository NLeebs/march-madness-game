// Redux
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { ScoredRound } from "@/types";
import type { GamePhase, PhaseState } from "./gamePhase";

export type AppState = PhaseState & {
  /** The team data for the chosen year is loading. Not about where the player is. */
  loading: boolean;
};

const getInitialState = (): AppState => ({
  phase: "start",
  currentRound: null,
  loading: true,
});

type SinglePhase = Exclude<GamePhase, "rounds">;

/**
 * A move that only applies from the phase it belongs to. These are the moves
 * driven by timers and by the season's replay: a late one must not pull the
 * player out of wherever they are by then.
 */
const moveFrom =
  (from: SinglePhase, to: SinglePhase) =>
  (state: AppState): AppState =>
    state.phase === from ? { phase: to, currentRound: null, loading: state.loading } : state;

const appStateSlice = createSlice({
  name: "appState",
  initialState: getInitialState,
  reducers: {
    restartGame: getInitialState,
    activateStartScreen: (): AppState => ({ phase: "start", currentRound: null, loading: false }),
    activateStartExit: moveFrom("start", "startExit"),
    activateSeasonEnter: moveFrom("startExit", "seasonEnter"),
    activateRegularSeason: moveFrom("seasonEnter", "regularSeason"),
    activateSelectionSunday: moveFrom("regularSeason", "selectionSunday"),
    activatePicks: (): AppState => ({ phase: "picks", currentRound: null, loading: false }),
    activatePlayin: (state): AppState => ({
      phase: "playin",
      currentRound: null,
      loading: state.loading,
    }),
    activateRound: (state, action: PayloadAction<ScoredRound>): AppState => ({
      phase: "rounds",
      currentRound: action.payload,
      loading: state.loading,
    }),
    activateRecap: (state): AppState => ({
      phase: "recap",
      currentRound: null,
      loading: state.loading,
    }),
    loadingStarted(state) {
      state.loading = true;
    },
    loadingComplete(state) {
      state.loading = false;
    },
  },
});

export const appStateActions = appStateSlice.actions;
export default appStateSlice;
