"use client";
import React, { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { hasReplayStarted, RootState, uiStateActions } from "@/store";
import { Button, PlayerScore, RestartGameButton } from "@/src/components";
import { PRIMARY_COLOR } from "@/src/constants";

/**
 * The tournament actions: the player's score (shown from the main-bracket replay on), then See
 * Recap and Play Again. The two buttons take their space from the start of that replay but stay
 * hidden until the recap, so the block doesn't grow (pushing the bracket down) when it ends.
 *
 * On narrow screens `clipRoot` is the bracket grid, which clips its off-screen rounds sideways
 * (overflow-x: clip). A clip box can't scroll to a focused element, so while the buttons aren't
 * fully inside it (an early round selected) they are inert: Tab skips them instead of landing
 * on a focus ring nobody can see.
 */
export const TournamentActions: React.FC<{ clipRoot?: React.RefObject<HTMLElement | null> }> = ({
  clipRoot,
}) => {
  const dispatch = useDispatch();
  const phase = useSelector((state: RootState) => state.appState.phase);
  const started = hasReplayStarted(phase);
  const buttonsHidden = phase !== "recap";
  const buttonsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const buttons = buttonsRef.current;
    const root = clipRoot?.current;
    if (!buttons || !root || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => buttons.toggleAttribute("inert", entry.intersectionRatio < 0.99),
      { root, threshold: [0, 0.99] },
    );
    observer.observe(buttons);
    return () => {
      observer.disconnect();
      buttons.removeAttribute("inert");
    };
  }, [clipRoot, started]);

  const showTournamentRecapButtonHandler = () => {
    dispatch(uiStateActions.toggleRecapDialog());
  };

  return (
    <div
      data-testid="tournament-actions"
      className="flex flex-col justify-start items-center gap-4 mb-4"
    >
      {started && <PlayerScore />}
      {started && (
        <div
          ref={buttonsRef}
          aria-hidden={buttonsHidden ? true : undefined}
          className={`flex flex-col justify-start items-center gap-4${buttonsHidden ? " invisible" : ""}`}
        >
          <Button
            onClick={showTournamentRecapButtonHandler}
            text="See Recap"
            backgroundColor={PRIMARY_COLOR}
          />
          <RestartGameButton />
        </div>
      )}
    </div>
  );
};
