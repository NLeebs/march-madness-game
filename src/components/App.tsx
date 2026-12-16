"use client";
import React from "react";
import { MotionConfig, AnimatePresence } from "framer-motion";
import { useSelector } from "react-redux";
import {
  isSeasonPhase,
  isStartPhase,
  isTournamentPhase,
  RootState,
} from "@/store";
import {
  StartScreen,
  Tournament,
  TournamentReplay,
  RegularSeason,
  TournamentRecapDialog,
} from "@/src/components";
import { useRecoverFromSeasonRateLimit, useRethrowPlaySeasonError } from "@/src/hooks";
import { requireConferenceMap } from "@/src/functions";

// 6. Slow down tourny playing
// 7. Add Banner announcing new stats for year
// 6. Select favorite team -> color changes
// 9. Winner animations

function App() {
  const phase = useSelector((state: RootState) => state.appState.phase);
  const teamStatsObject = useSelector((state: RootState) => state.teamStats);
  // A season request that fails after the start screen is gone.
  useRethrowPlaySeasonError();
  // A rate-limited season request goes back to the start screen with a toast.
  useRecoverFromSeasonRateLimit();

  return (
    <MotionConfig reducedMotion="user">
      {isStartPhase(phase) && <StartScreen />}
      <AnimatePresence>
        {isSeasonPhase(phase) && (
          <RegularSeason
            teamStats={requireConferenceMap(teamStatsObject.teamStats)}
          />
        )}
        {isTournamentPhase(phase) && <Tournament />}
      </AnimatePresence>
      <TournamentReplay />
      {phase === "recap" && <TournamentRecapDialog />}
    </MotionConfig>
  );
}

export default App;
