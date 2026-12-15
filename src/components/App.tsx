"use client";
import React, { useEffect } from "react";
import { MotionConfig, AnimatePresence } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import {
  isSeasonPhase,
  isStartPhase,
  isTournamentPhase,
  uiStateActions,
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
  const dispatch = useDispatch();

  const phase = useSelector((state: RootState) => state.appState.phase);
  const teamStatsObject = useSelector((state: RootState) => state.teamStats);
  // A season request that fails after the start screen is gone.
  useRethrowPlaySeasonError();
  // A rate-limited season request goes back to the start screen with a toast.
  useRecoverFromSeasonRateLimit();

  useEffect(() => {
    function handleResize() {
      const screenSizeObj = {
        screenWidth: window.innerWidth,
        screenHeight: window.innerHeight,
      };
      dispatch(uiStateActions.screenSize(screenSizeObj));
    }

    window.addEventListener("resize", handleResize);
    handleResize();

    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, [dispatch]);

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
