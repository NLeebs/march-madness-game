"use client";
import React from "react";
import { useSelector } from "react-redux";
import type { RootState } from "@/store";
import { PlayPlayinGames } from "./PlayPlayinGames";
import { PlayTournamentGames } from "./PlayTournamentGames";

/**
 * Mounts the tournament replay drivers for the current phase: the play-in
 * games, then the rounds until the recap. Used by App and the game tests.
 */
export const TournamentReplay: React.FC = () => {
  const phase = useSelector((state: RootState) => state.appState.phase);
  return (
    <>
      {phase === "playin" && <PlayPlayinGames />}
      {phase === "rounds" && <PlayTournamentGames />}
    </>
  );
};
