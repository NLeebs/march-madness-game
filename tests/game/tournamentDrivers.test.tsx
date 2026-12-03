import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import type { AnyAction } from "@reduxjs/toolkit";
import { fieldStore } from "./helpers/fieldStore";
import { renderWithStore } from "./helpers/renderWithStore";
import { pickChalk, playTournament } from "./helpers/runGame";
import { seedMathRandom } from "./helpers/rng";
import { appStateActions, tournamentActions } from "@/store";
import { GAME_TEST_TIMEOUT } from "./helpers/timeout";
import type { ScoredRound } from "@/types";
import { getNextRoundInfo } from "@/src/components/Tournament/TournamentMatchup";
import { PlayTournamentGames } from "@/src/components/Tournament/PlayTournamentGames";
import { PlayPlayinGames } from "@/src/components/Tournament/PlayPlayinGames";
import { TournamentReplay } from "@/src/components/Tournament/TournamentReplay";
import { GameDataError } from "@/src/functions/generic/GameDataError";

afterEach(() => cleanup());

type Slot = { team: string; seed: number | string; win?: boolean };
type ByRegion = Record<string, Slot[][]>;

const POINTS = [10, 20, 40, 80, 160, 320];
const ROUNDS = [1, 2, "sweet sixteen", "elite eight", "final four", "finals"];
const PICK_KEYS = [
  "roundTwoPicks",
  "roundSweetSixteenPicks",
  "roundEliteEightPicks",
  "roundFinalFourPicks",
  "roundFinalsPicks",
  "champion",
] as const;
const PLACEHOLDERS = [
  "playinGameSeed16Game1",
  "playinGameSeed16Game2",
  "playinGameSeed11Game1",
  "playinGameSeed11Game2",
];

const flat = (m: ByRegion): Slot[] =>
  Object.keys(m)
    .filter((r) => r !== "playin")
    .flatMap((r) => m[r].flat());

describe("pickChalk", () => {
  it("picks the better seed in every game, round by round, placeholders included", () => {
    const { store } = fieldStore(1);
    store.dispatch(tournamentActions.setRoundOneMatchups());
    pickChalk(store);
    const { tournament, tournamentPlayersPicks } = store.getState();
    const picks = tournamentPlayersPicks.picks as unknown as Record<string, ByRegion>;

    // round one -> roundTwoPicks: the pick at game g is the better seed of game g
    const r1 = tournament.roundOneMatchups as unknown as ByRegion;
    for (const region of ["west", "east", "south", "midwest"]) {
      r1[region].forEach((game, g) => {
        const better = Number(game[1].seed) < Number(game[0].seed) ? game[1] : game[0];
        const slot = picks.roundTwoPicks[region][Math.floor(g / 2)][g % 2];
        expect(slot.team).toBe(better.team);
        expect(Number(slot.seed)).toBe(Number(better.seed));
      });
    }
    // every slot of every later round is filled: 32 + 16 + 8 + 4 + 2 + 1
    const filled = (key: string) =>
      Object.values(picks[key])
        .flatMap((ms) => ms.flat())
        .filter((t) => t.team !== "");
    expect(PICK_KEYS.map((k) => filled(k).length)).toEqual([32, 16, 8, 4, 2, 1]);
    // the 16-seed placeholder never beats a 1 seed under chalk
    expect(PLACEHOLDERS.slice(0, 2)).not.toContain(picks.champion.champion[0][0].team);
  }, GAME_TEST_TIMEOUT);
});

describe("playTournament invariants", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("seed %i", async (seed) => {
    const { store, actions } = fieldStore(seed);
    const seeded = seedMathRandom(seed);
    try {
      const before = actions.length;
      await playTournament(store);
      const mine = actions.slice(before);
      const { tournament, tournamentPlayersPicks, appState } = store.getState();
      const picks = tournamentPlayersPicks.picks as unknown as Record<string, ByRegion>;
      expect(appState.tournamentRecap).toBe(true);

      // play-in winners occupy the four placeholder slots; placeholders are gone
      const r1 = tournament.roundOneMatchups as unknown as ByRegion & {
        playin: Record<string, Slot[][]>;
      };
      const winnerOf = (seedType: string, g: number) => {
        const game = r1.playin[seedType][g];
        expect(game.filter((t) => t.win)).toHaveLength(1);
        return game.find((t) => t.win)!.team;
      };
      expect(r1.west[0][1].team).toBe(winnerOf("sixteenSeeds", 0));
      expect(r1.east[0][1].team).toBe(winnerOf("sixteenSeeds", 1));
      expect(r1.south[4][1].team).toBe(winnerOf("elevenSeeds", 0));
      expect(r1.midwest[4][1].team).toBe(winnerOf("elevenSeeds", 1));
      const everyTeam = [
        ...flat(r1),
        ...PICK_KEYS.flatMap((k) => flat(picks[k])),
      ].map((t) => t.team);
      PLACEHOLDERS.forEach((p) => expect(everyTeam).not.toContain(p));

      // halving rounds, one winner per matchup, only winners advance
      const matchups = [
        r1 as ByRegion,
        tournament.roundTwoMatchups,
        tournament.roundSweetSixteenMatchups,
        tournament.roundEliteEightMatchups,
        tournament.roundFinalFourMatchups,
        tournament.roundFinalsMatchups,
      ] as unknown as ByRegion[];
      expect(matchups.map((m) => flat(m).length)).toEqual([64, 32, 16, 8, 4, 2]);
      const winners = matchups.map((m) =>
        Object.keys(m)
          .filter((r) => r !== "playin")
          .flatMap((r) => m[r])
          .map((game) => {
            expect(game.filter((t) => t.win === true)).toHaveLength(1);
            expect(game.filter((t) => t.win === false)).toHaveLength(1);
            return game.find((t) => t.win)!.team;
          }),
      );
      expect(winners.map((w) => w.length)).toEqual([32, 16, 8, 4, 2, 1]);
      matchups.slice(1).forEach((m, i) => {
        expect(flat(m).map((t) => t.team).sort()).toEqual([...winners[i]].sort());
      });

      // champion is the finals winner
      const champ = (tournament.champion as unknown as ByRegion).champion[0];
      expect(champ).toHaveLength(1);
      expect(champ[0].team).toBe(winners[5][0]);

      // playerScore recomputed from the recorded results and the final picks
      const results = mine.filter((a) => a.type.endsWith("setTournamentGameResults"));
      let expected = 0;
      ROUNDS.forEach((round, r) => {
        const won = results
          .filter((a) => a.payload.round === round)
          .map((a) => a.payload.results.winningTeam as string);
        expect(won).toHaveLength(32 / 2 ** r);
        flat(picks[PICK_KEYS[r]]).forEach((slot) => {
          if (won.includes(slot.team)) expected += POINTS[r];
        });
      });
      expect(tournament.playerScore).toBe(expected);

      // phase flags and the recap dialog
      const phases = mine
        .map((a: AnyAction) => a.type as string)
        .filter((t) => t.startsWith("appState/"))
        .map((t) => t.replace("appState/", ""));
      expect(phases).toEqual([
        "activateTournament",
        "activateTournamentSelectionStage",
        "activateTournamentPlayinGamesState",
        "activateTournamentStandardGames",
        "activateTournamentRoundTwo",
        "activateTournamentSweetSixteen",
        "activateTournamentEliteEight",
        "activateTournamentFinalFour",
        "activateTournamentFinals",
        "activateTournamentRecap",
      ]);
      expect(mine.filter((a) => a.type === "uiState/toggleRecapDialog")).toHaveLength(1);
      expect(store.getState().uiState.isRecapDialogOpen).toBe(true);
    } finally {
      seeded.restore();
    }
  }, GAME_TEST_TIMEOUT);
});

describe("getNextRoundInfo", () => {
  it("getNextRoundInfo returns the same values as before for every round and region", () => {
    expect(getNextRoundInfo("elite eight", "west", 0)).toEqual({ nextRoundRegion: "eastWest", teamIndex: 0 });
    expect(getNextRoundInfo("elite eight", "east", 0)).toEqual({ nextRoundRegion: "eastWest", teamIndex: 1 });
    expect(getNextRoundInfo("elite eight", "south", 0)).toEqual({ nextRoundRegion: "southMidwest", teamIndex: 0 });
    expect(getNextRoundInfo("elite eight", "midwest", 0)).toEqual({ nextRoundRegion: "southMidwest", teamIndex: 1 });
    expect(getNextRoundInfo("final four", "eastWest", 0)).toEqual({ nextRoundRegion: "championship", teamIndex: 0 });
    expect(getNextRoundInfo("final four", "southMidwest", 0)).toEqual({ nextRoundRegion: "championship", teamIndex: 1 });
    expect(getNextRoundInfo("finals", "championship", 0)).toEqual({ nextRoundRegion: "champion", teamIndex: 0 });
    for (const round of [1, 2, "sweet sixteen", "playin", "champion"] as const) {
      for (const region of ["west", "east", "south", "midwest"] as const) {
        expect(getNextRoundInfo(round, region, 3)).toEqual({ nextRoundRegion: region, teamIndex: 3 });
      }
    }
  });
});

describe("drivers replay the stored simulation", () => {
  it("drivers dispatch exactly the stored simulation's results", async () => {
    const { store, actions } = fieldStore(3);
    const seeded = seedMathRandom(3);
    try {
      const before = actions.length;
      await playTournament(store);
      const mine = actions.slice(before);
      const simulation = store.getState().tournament.simulation;
      expect(simulation).not.toBeNull();
      const playin = mine
        .filter((a) => a.type === "tournament/setPlayinGameResults")
        .map((a) => a.payload);
      expect(playin).toEqual(simulation!.playin);
      const replaced = mine
        .filter((a) => a.type === "tournamentPlayersPicks/replacePlayinPicksWithWinner")
        .map((a) => a.payload);
      expect(replaced).toEqual(
        simulation!.playin.map(({ gameIndex, winningTeam, seedType }) => ({
          gameIndex,
          winningTeam,
          seedType,
        })),
      );
      ROUNDS.forEach((round) => {
        const results = mine
          .filter(
            (a) => a.type === "tournament/setTournamentGameResults" && a.payload.round === round,
          )
          .map((a) => a.payload.results);
        expect(results).toEqual(simulation!.rounds[round as ScoredRound]);
        const scores = mine.filter(
          (a) => a.type === "tournament/recordRoundScore" && a.payload.round === round,
        );
        expect(scores).toHaveLength(1);
        expect(scores[0].payload.points).toBe(
          simulation!.roundPoints[round as ScoredRound],
        );
        expect(scores[0].payload.winningTeams).toEqual(results.map((r) => r.winningTeam));
      });
    } finally {
      seeded.restore();
    }
  }, GAME_TEST_TIMEOUT);

  it("drivers dispatch the whole replay in today's order", async () => {
    const { store, actions } = fieldStore(3);
    const seeded = seedMathRandom(3);
    try {
      const before = actions.length;
      await playTournament(store);
      const after = actions.slice(before);
      const first = after.findIndex(
        (a) => a.type === "tournamentPlayersPicks/replacePlayinPicksWithWinner",
      );
      expect(first).toBeGreaterThanOrEqual(0);
      const mine = after.slice(first).map((a) => ({ type: a.type, payload: a.payload }));

      const simulation = store.getState().tournament.simulation!;
      const picks = store.getState().tournamentPlayersPicks.picks;
      const next: { type: string; payload?: unknown }[][] = [
        [{ type: "appState/activateTournamentRoundTwo", payload: undefined }],
        [{ type: "appState/activateTournamentSweetSixteen", payload: undefined }],
        [{ type: "appState/activateTournamentEliteEight", payload: undefined }],
        [{ type: "appState/activateTournamentFinalFour", payload: undefined }],
        [{ type: "appState/activateTournamentFinals", payload: undefined }],
        [
          { type: "appState/activateTournamentRecap", payload: undefined },
          { type: "uiState/toggleRecapDialog", payload: undefined },
        ],
      ];
      const expected = [
        ...simulation.playin.flatMap((r) => [
          {
            type: "tournamentPlayersPicks/replacePlayinPicksWithWinner",
            payload: { gameIndex: r.gameIndex, winningTeam: r.winningTeam, seedType: r.seedType },
          },
          { type: "tournament/setPlayinGameResults", payload: r },
        ]),
        { type: "appState/activateTournamentStandardGames", payload: undefined },
        ...ROUNDS.flatMap((r, i) => {
          const round = r as ScoredRound;
          return [
            ...simulation.rounds[round].map((results) => ({
              type: "tournament/setTournamentGameResults",
              payload: { results, round },
            })),
            {
              type: "tournament/recordRoundScore",
              payload: {
                round,
                winningTeams: simulation.rounds[round].map((g) => g.winningTeam),
                points: simulation.roundPoints[round],
                picks: picks[PICK_KEYS[i]],
              },
            },
            ...next[i],
          ];
        }),
      ];
      expect(mine).toEqual(expected);
    } finally {
      seeded.restore();
    }
  }, GAME_TEST_TIMEOUT);

  it("playerScore equals simulation.score", async () => {
    const { store } = fieldStore(4);
    const seeded = seedMathRandom(4);
    try {
      await playTournament(store);
      const { playerScore, simulation } = store.getState().tournament;
      expect(simulation).not.toBeNull();
      expect(playerScore).toBe(simulation!.score);
    } finally {
      seeded.restore();
    }
  }, GAME_TEST_TIMEOUT);
});

class CatchError extends React.Component<
  { onError: (error: unknown) => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

describe("drivers without a simulation", () => {
  const renderDriverWithoutSimulation = (driver: React.ReactElement, roundOne: boolean) => {
    const { store } = fieldStore(1);
    store.dispatch(appStateActions.activateTournament());
    store.dispatch(tournamentActions.setRoundOneMatchups());
    store.dispatch(appStateActions.activateTournamentPlayinGamesState());
    if (roundOne) store.dispatch(appStateActions.activateTournamentStandardGames());
    const errors: unknown[] = [];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderWithStore(<CatchError onError={(e) => errors.push(e)}>{driver}</CatchError>, store);
    } finally {
      quiet.mockRestore();
    }
    return { errors, store };
  };

  it("PlayTournamentGames with no simulation crashes with GameDataError", () => {
    const { errors, store } = renderDriverWithoutSimulation(<PlayTournamentGames />, true);
    // StrictMode runs the effect twice, so the boundary catches the error twice.
    expect(errors).toHaveLength(2);
    errors.forEach((e) => {
      expect(e).toBeInstanceOf(GameDataError);
      expect((e as Error).message).toBe("no tournament results");
    });
    expect(store.getState().appState.tournamentPlayRoundTwo).toBe(false);
  });

  it("PlayPlayinGames with no simulation crashes with GameDataError", () => {
    const { errors, store } = renderDriverWithoutSimulation(<PlayPlayinGames />, false);
    // StrictMode runs the effect twice, so the boundary catches the error twice.
    expect(errors).toHaveLength(2);
    errors.forEach((e) => expect(e).toBeInstanceOf(GameDataError));
    expect(store.getState().appState.tournamentPlayGames).toBe(false);
  });
});

describe("TournamentReplay", () => {
  // A remount partway through the replay (e.g. the page mounts again with the same store)
  // must resume at the next unplayed round: never replay a round, never skip one.
  it.each(["appState/activateTournamentStandardGames", "appState/activateTournamentSweetSixteen", "appState/activateTournamentFinals"])(
    "TournamentReplay mounted after %s resumes with the rest of the replay",
    async (cutType) => {
      // A full replay, recorded.
      const full = fieldStore(6);
      const seeded = seedMathRandom(6);
      try {
        const before = full.actions.length;
        await playTournament(full.store);
        cleanup();
        const replay = full.actions.slice(before);
        const cut = replay.findIndex((a) => a.type === cutType);
        expect(cut).toBeGreaterThanOrEqual(0);

        // The same game, stopped at the cut: the first part dispatched straight to the store.
        const partial = fieldStore(6);
        replay.slice(0, cut + 1).forEach((action) => partial.store.dispatch(action));
        const resumeFrom = partial.actions.length;
        await act(async () => {
          renderWithStore(<TournamentReplay />, partial.store);
        });

        const strip = (list: AnyAction[]) => list.map(({ type, payload }) => ({ type, payload }));
        expect(strip(partial.actions.slice(resumeFrom))).toEqual(strip(replay.slice(cut + 1)));
        expect(partial.store.getState().tournament).toEqual(full.store.getState().tournament);
        expect(partial.store.getState().tournamentPlayersPicks).toEqual(
          full.store.getState().tournamentPlayersPicks,
        );
        const { playerScore, simulation } = partial.store.getState().tournament;
        expect(playerScore).toBe(simulation!.score);
      } finally {
        seeded.restore();
      }
    },
    GAME_TEST_TIMEOUT,
  );

  it("TournamentReplay replays nothing once the tournament is over", async () => {
    const { store, actions } = fieldStore(5);
    const seeded = seedMathRandom(5);
    try {
      await playTournament(store);
      cleanup();
      const before = actions.length;
      await act(async () => {
        renderWithStore(<TournamentReplay />, store);
      });
      const replayed = actions
        .slice(before)
        .filter((a) => a.type.startsWith("tournament") || a.type.startsWith("appState/activate"));
      expect(replayed).toEqual([]);
      expect(store.getState().appState.tournamentRecap).toBe(true);
    } finally {
      seeded.restore();
    }
  }, GAME_TEST_TIMEOUT);
});
