// React Functions
import { useEffect } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import {
  RootState,
  appStateActions,
  tournamentPlayersPicksActions,
  tournamentActions,
} from "@/store";
import { GameDataError } from "@/src/functions/generic";

/** Replays the server's play-in results (state.tournament.simulation). */
export const PlayPlayinGames = () => {
  const dispatch = useDispatch();
  const store = useStore<RootState>();

  const simulation = useSelector(
    (state: RootState) => state.tournament.simulation
  );

  useEffect(() => {
    if (!simulation) {
      throw new GameDataError("no tournament results", { phase: "playin" });
    }
    // activateTournamentStandardGames clears the flag, so a second run of this
    // effect (StrictMode) replays nothing.
    if (!store.getState().appState.tournamentPlayPlayinGames) return;
    simulation.playin.forEach((result) => {
      const { gameIndex, winningTeam, seedType } = result;
      dispatch(
        tournamentPlayersPicksActions.replacePlayinPicksWithWinner({
          gameIndex,
          winningTeam,
          seedType,
        })
      );
      dispatch(tournamentActions.setPlayinGameResults(result));
    });
    dispatch(appStateActions.activateTournamentStandardGames());
  }, [dispatch, store, simulation]);

  return null;
};
