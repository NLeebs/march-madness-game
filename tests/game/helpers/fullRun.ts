import React from "react";
import type { AnyAction } from "@reduxjs/toolkit";
import { SelectionSunday } from "@/src/components/RegularSeason/SelectionSunday";
import type { AppStore } from "@/store";
import { buildLeague, configureStoreForLeague } from "@/tests/factories";
import type { League } from "@/tests/factories";
import { createFastStore } from "./fastStore";
import { enterRegularSeason } from "./phases";
import { recordActions, renderWithStore } from "./renderWithStore";
import { seedMathRandom } from "./rng";
import { playSeason, playTournament } from "./runGame";

export interface FullRun {
  league: League;
  store: AppStore;
  actions: AnyAction[];
  /** Every phase entered after `start`, in order; `rounds: <round>` for each round of the replay. */
  phaseSequence: string[];
  /** Total Math.random calls over the whole run. */
  draws: number;
}

/**
 * One whole game on a fresh fast store with a single seeded Math.random stream:
 * configure -> enterRegularSeason -> playSeason (simulateSeason, stored and
 * replayed) -> render SelectionSunday (the stored selection) ->
 * playTournament (chalk picks). Fake timers are switched on by playSeason; the
 * caller restores real timers and calls cleanup(). Math.random is restored here.
 */
export async function playFullGame(seed: number): Promise<FullRun> {
  const league = buildLeague();
  const { middleware, actions } = recordActions();
  const store = createFastStore({ extraMiddleware: [middleware] });
  configureStoreForLeague(store, league);

  const phaseName = () => {
    const { phase, currentRound } = store.getState().appState;
    return phase === "rounds" ? `rounds: ${currentRound}` : phase;
  };
  const phaseSequence: string[] = [];
  let previous = phaseName();
  const unsubscribe = store.subscribe(() => {
    const next = phaseName();
    if (next !== previous) phaseSequence.push(next);
    previous = next;
  });

  const seeded = seedMathRandom(seed);
  let draws = 0;
  try {
    enterRegularSeason(store);
    await playSeason(store, league);
    renderWithStore(React.createElement(SelectionSunday), store);
    await playTournament(store);
    draws = seeded.calls();
  } finally {
    seeded.restore();
    unsubscribe();
  }
  return { league, store, actions, phaseSequence, draws };
}
