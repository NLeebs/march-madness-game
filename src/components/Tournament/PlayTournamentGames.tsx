import { useEffect } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import type { UnknownAction } from "@reduxjs/toolkit";
import {
  RootState,
  appStateActions,
  uiStateActions,
  tournamentActions,
} from "@/store";
import { GameDataError } from "@/src/functions/generic";
import { ROUND_CONFIG } from "@/src/functions/tournament";
import type { ScoredRound } from "@/types";

/** What to dispatch after a round has been replayed and scored. */
const AFTER_ROUND: Record<ScoredRound, () => UnknownAction[]> = {
  1: () => [appStateActions.activateRound(2)],
  2: () => [appStateActions.activateRound("sweet sixteen")],
  "sweet sixteen": () => [appStateActions.activateRound("elite eight")],
  "elite eight": () => [appStateActions.activateRound("final four")],
  "final four": () => [appStateActions.activateRound("finals")],
  finals: () => [
    appStateActions.activateRecap(),
    uiStateActions.toggleRecapDialog(),
  ],
};

/**
 * Replays the server's results (state.tournament.simulation) round by round:
 * each round's results, then its score against the picks for the next round,
 * then the action that starts the next round (which re-runs the effect).
 * The round and picks are read from the store, not the render: a second run of
 * the effect (StrictMode) or a remount replays the next unplayed round, never
 * one already played.
 */
export const PlayTournamentGames = () => {
  const dispatch = useDispatch();
  const store = useStore<RootState>();

  // Subscribed only so the effect re-runs when the round changes or the
  // results arrive; the effect reads everything from one live snapshot.
  const currentRound = useSelector(
    (state: RootState) => state.appState.currentRound
  );
  const storedSimulation = useSelector(
    (state: RootState) => state.tournament.simulation
  );

  useEffect(() => {
    const state = store.getState();
    const round = state.appState.currentRound;
    if (round === null) return;
    const { simulation } = state.tournament;
    if (!simulation) {
      throw new GameDataError("no tournament results", { round });
    }
    const results = simulation.rounds[round];
    results.forEach((result) => {
      dispatch(
        tournamentActions.setTournamentGameResults({ results: result, round })
      );
    });
    dispatch(
      tournamentActions.recordRoundScore({
        round,
        winningTeams: results.map((result) => result.winningTeam),
        points: simulation.roundPoints[round],
        picks: state.tournamentPlayersPicks.picks[ROUND_CONFIG[round].nextPicksKey],
      })
    );
    AFTER_ROUND[round]().forEach((action) => dispatch(action));
  }, [dispatch, store, currentRound, storedSimulation]);

  return null;
};
