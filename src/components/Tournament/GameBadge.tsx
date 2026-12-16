import React from "react";
import type { GameFlags } from "@/types";

/**
 * Marks an overtime game or a buzzer beater, on the line between the two teams.
 * z-10 like the team cards (it comes after them, so it is on top): any higher shows over the Dialog backdrop.
 */
export const GameBadge: React.FC<Partial<GameFlags>> = ({
  overtimes = 0,
  buzzerBeater = false,
}) => {
  if (overtimes === 0 && !buzzerBeater) return null;

  return (
    <div
      data-testid="game-badge"
      className="absolute right-2 top-1/2 -translate-y-1/2 z-10 pointer-events-none whitespace-nowrap rounded-full px-2 text-xs leading-4 font-semibold bg-amber-400 text-slate-900"
    >
      {overtimes > 0 && (overtimes === 1 ? "OT" : `${overtimes}OT`)}
      {overtimes > 0 && buzzerBeater && " · "}
      {buzzerBeater && (
        <>
          <span aria-hidden="true">🚨 </span>Buzzer beater
        </>
      )}
    </div>
  );
};
