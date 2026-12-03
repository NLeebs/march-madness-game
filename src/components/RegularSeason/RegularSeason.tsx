"use client";
import React, { useEffect } from "react";
import { motion } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import { appStateActions, RootState } from "@/store";
import { separatePowerConferences } from "@/src/functions";
import {
  Button,
  ConferenceGroups,
  PlayRegularSeasonGames,
  SelectionSunday,
} from "@/src/components";
import {
  TIMER_TRIGGER_FADE,
  PRIMARY_COLOR,
  POWER_CONFERENCE_LIST,
} from "@/src/constants";
import { ConferenceMap } from "@/models";

interface RegularSeasonProps {
  teamStats: ConferenceMap;
}

export const RegularSeason: React.FC<RegularSeasonProps> = ({ teamStats }) => {
  const dispatch = useDispatch();

  const appState = useSelector((state: RootState) => state.appState);

  // Split conferences for visualization
  const powerConferences = POWER_CONFERENCE_LIST;
  const otherConferences = separatePowerConferences(
    teamStats,
    powerConferences
  );

  // Ends the fade-in transition. Cleared on unmount, so StrictMode's second run
  // (or leaving the page early) never leaves a stray timer behind.
  useEffect(() => {
    const timer = setTimeout(() => {
      dispatch(appStateActions.deactivateTransition());
    }, TIMER_TRIGGER_FADE * 1000);
    return () => clearTimeout(timer);
  }, [dispatch]);

  const selectionSundayButtonHandler = () => {
    dispatch(appStateActions.activateTournament());
    dispatch(appStateActions.activateTournamentSelectionStage());
  };

  return (
    <div
      data-testid="regular-season"
      className="h-[calc(100vh-5rem)] overflow-y-scroll pb-12"
    >
      <motion.div
        exit={{ opacity: 0 }}
        className="flex flex-col justify-center items-center p-8 gap-y-12"
      >
        <div className="flex flex-row flex-wrap justify-center gap-12">
          {powerConferences.map((conf) => (
            <ConferenceGroups
              key={conf}
              isPowerConf="true"
              conferenceKey={conf}
              conferenceTeams={teamStats[conf]}
            />
          ))}
          {otherConferences.map((conf) => (
            <ConferenceGroups
              key={conf}
              isPowerConf="false"
              conferenceKey={conf}
              conferenceTeams={teamStats[conf]}
            />
          ))}
        </div>
      </motion.div>
      {!appState.transition &&
        appState.regularSeason &&
        !appState.selectionSunday && <PlayRegularSeasonGames />}
      {appState.selectionSunday && <SelectionSunday />}
      {appState.selectionSunday && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="w-full flex justify-center fixed z-10 bottom-10 motion-safe:animate-bounce"
        >
          <Button
            onClick={selectionSundayButtonHandler}
            text="Go to Tournament"
            backgroundColor={PRIMARY_COLOR}
          />
        </motion.div>
      )}
    </div>
  );
};
