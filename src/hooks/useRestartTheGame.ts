"use client";
import { useDispatch } from "react-redux";
import {
  appStateActions,
  uiStateActions,
  teamScheduleActions,
  regularSeasonRecordActions,
  tournamentPlayersPicksActions,
  tournamentActions,
  teamStatsActions,
} from "@/store";

export const useRestartTheGame = () => {
  const dispatch = useDispatch();

  // Clears all game state, the tournament year included: the start screen falls back to the
  // latest year and Start sets the year. Setting it here, after a fetch, would undo a year the
  // player picked while the fetch was out.
  const restartTheGame = async () => {
    dispatch(appStateActions.restartGame());
    dispatch(uiStateActions.restartGame());
    dispatch(teamScheduleActions.restartGame());
    dispatch(regularSeasonRecordActions.restartGame());
    dispatch(tournamentPlayersPicksActions.restartGame());
    dispatch(tournamentActions.restartGame());
    dispatch(teamStatsActions.restartGame());
  };
  return { restartTheGame };
};
