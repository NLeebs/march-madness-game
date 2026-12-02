"use client";
import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import { RootState, appStateActions, tournamentActions } from "@/store";
import { delay, requireConferenceMap } from "@/src/functions";
import { usePlaySeason } from "@/src/hooks";
import { storeSeason } from "@/src/utils";
import { isRateLimitError } from "@/utils/errorHandling";
import { BasketballSVG } from "@/src/components/Graphics";
import {
  SMALL_BREAK_POINT,
  LARGE_BREAK_POINT,
  PRIMARY_COLOR,
  SECONDARY_COLOR,
  TIMER_BETWEEN_APP_STATES,
} from "@/src/constants";

interface StartButtonProps {
  yearId: string;
  tournamentScoringRuleId: string;
  isLoading?: boolean;
}

export const StartButton = ({
  yearId,
  tournamentScoringRuleId,
  isLoading = false,
}: StartButtonProps) => {
  const dispatch = useDispatch();

  const screenWidth = useSelector(
    (state: RootState) => state.uiState.screenWidth
  );

  const [elRotation, setElRotation] = useState("");

  const isTranstion = useSelector(
    (state: RootState) => state.appState.transition
  );

  const teamStats = useSelector(
    (state: RootState) => state.teamStats.teamStats
  );
  // Stored from the mutation's own onSuccess: the start screen is gone a
  // second after Start, before a slow response arrives.
  const { mutate } = usePlaySeason({
    onSuccess: (result) =>
      storeSeason(dispatch, result, requireConferenceMap(teamStats)),
  });
  // The season request goes once per game; a second click does nothing
  // (unless the request was rate-limited, which lets Start work again).
  const startedRef = useRef(false);
  // Set when this click's season request answers 429, so the end of the
  // transition doesn't start the season (App toasts and resets the screen).
  const rateLimitedRef = useRef(false);
  // Errors thrown in a click handler skip the error boundary; rethrow during render.
  const [submitError, setSubmitError] = useState<unknown>(null);
  if (submitError) throw submitError;

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const centerX = window.innerWidth / 2;
      const centerY = window.innerHeight / 2;
      const elAngleRadians = Math.atan2(
        e.clientY - centerY,
        e.clientX - centerX
      );
      const elAngleDegrees = (elAngleRadians * 180) / Math.PI + "";

      if (isTranstion) return;
      setElRotation(elAngleDegrees);
    };

    if (screenWidth >= LARGE_BREAK_POINT) {
      window.addEventListener("mousemove", handleMouseMove);
      return () => {
        window.removeEventListener("mousemove", handleMouseMove);
      };
    }
  }, [screenWidth, isTranstion]);

  const activateRegularSeason = async () => {
    if (startedRef.current) return;
    startedRef.current = true;
    rateLimitedRef.current = false;
    try {
      // The server plays the season while the transition runs.
      mutate(
        { yearId },
        {
          onError: (error) => {
            // Other errors are thrown to the error boundary by the hook.
            if (!isRateLimitError(error)) return;
            rateLimitedRef.current = true;
            startedRef.current = false;
          },
        }
      );
      dispatch(appStateActions.activateTransition());
      await Promise.all([delay(TIMER_BETWEEN_APP_STATES)]).then(() => {
        if (rateLimitedRef.current) {
          rateLimitedRef.current = false;
          return;
        }
        dispatch(tournamentActions.setYearId(yearId));
        dispatch(
          tournamentActions.setTournamentScoringRulesId(tournamentScoringRuleId)
        );
        dispatch(appStateActions.activateRegularSeason());
      });
    } catch (error) {
      setSubmitError(error);
    }
  };

  return (
    <motion.button
      onClick={activateRegularSeason}
      disabled={isLoading}
      aria-label="Start the game"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className={`relative rounded-full transition-transform ease-out ${
        isTranstion
          ? "motion-safe:animate-startTheGameBasketball"
          : "hover:scale-110"
      } focus-visible:outline-neutral-300`}
    >
      <div
        className={`absolute inset-0 w-full h-full z-10 flex justify-center items-center rounded-full ${
          isLoading ? "opacity-50" : "opacity-20"
        }`}
        style={{
          backgroundColor: `${isLoading ? "#d1d5db" : PRIMARY_COLOR}`,
        }}
      ></div>
      <div
        className={`absolute inset-0 w-full h-full z-10 flex justify-center items-center rounded-full`}
      >
        <h2
          className={`text-6xl md:text-7xl ${!isLoading && "text-neutral-50"}`}
        >
          {isLoading ? "Loading..." : "Start"}
        </h2>
      </div>
      <div
        className={`${isLoading && "motion-safe:animate-spin"}`}
        style={{ transform: !isLoading ? `rotate(${elRotation}deg)` : undefined }}
      >
        <BasketballSVG
          size={screenWidth >= SMALL_BREAK_POINT ? 400 : 300}
          basketballColor={PRIMARY_COLOR}
          seamColor={SECONDARY_COLOR}
        />
      </div>
    </motion.button>
  );
};
