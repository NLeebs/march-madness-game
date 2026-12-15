import { describe, it, expect } from "vitest";
import appStateSlice, { appStateActions as actions, type AppState } from "@/store/appStateSlice";
import { GAME_PHASES, type GamePhase } from "@/store/gamePhase";
import { SCORED_ROUNDS } from "@/src/functions/tournament/roundConfig";

const { reducer } = appStateSlice;

/** The state in a phase: round 2 during the rounds, nothing loading. */
const at = (phase: GamePhase): AppState =>
  phase === "rounds"
    ? { phase, currentRound: 2, loading: false }
    : { phase, currentRound: null, loading: false };

const GUARDED = [
  ["start", actions.activateStartExit(), "startExit"],
  ["startExit", actions.activateSeasonEnter(), "seasonEnter"],
  ["seasonEnter", actions.activateRegularSeason(), "regularSeason"],
  ["regularSeason", actions.activateSelectionSunday(), "selectionSunday"],
] as const;

describe("appStateSlice", () => {
  it("starts on the start screen, loading", () => {
    expect(reducer(undefined, { type: "init" })).toEqual({
      phase: "start",
      currentRound: null,
      loading: true,
    });
  });

  it.each(GUARDED)("moves on from %s, and only from there", (from, action, to) => {
    expect(reducer(at(from), action)).toEqual(at(to));
    for (const other of GAME_PHASES.filter((phase) => phase !== from))
      expect(reducer(at(other), action)).toEqual(at(other));
  });

  it("a guarded move keeps loading as it was", () => {
    expect(reducer({ ...at("start"), loading: true }, actions.activateStartExit())).toEqual({
      ...at("startExit"),
      loading: true,
    });
  });

  it("starts each round from any point of the replay", () => {
    for (const round of SCORED_ROUNDS)
      for (const from of ["playin", "rounds"] as const)
        expect(reducer(at(from), actions.activateRound(round))).toEqual({
          phase: "rounds",
          currentRound: round,
          loading: false,
        });
  });

  it("starts the play-in games after the picks", () => {
    expect(reducer(at("picks"), actions.activatePlayin())).toEqual(at("playin"));
  });

  it("clears the round when the recap starts", () => {
    expect(reducer(at("rounds"), actions.activateRecap())).toEqual(at("recap"));
  });

  it.each([
    ["activateStartScreen", "start"],
    ["activatePicks", "picks"],
  ] as const)("%s turns loading off", (name, phase) => {
    expect(reducer({ ...at("selectionSunday"), loading: true }, actions[name]())).toEqual(at(phase));
  });

  it("restartGame returns to the initial state", () => {
    expect(reducer(at("recap"), actions.restartGame())).toEqual({
      phase: "start",
      currentRound: null,
      loading: true,
    });
  });

  it("loading never changes the phase", () => {
    const loading = { ...at("startExit"), loading: true };
    expect(reducer(at("startExit"), actions.loadingStarted())).toEqual(loading);
    expect(reducer(loading, actions.loadingComplete())).toEqual(at("startExit"));
  });
});
