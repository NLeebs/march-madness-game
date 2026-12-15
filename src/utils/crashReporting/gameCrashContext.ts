import { isTournamentPhase, type GamePhase } from "@/store/gamePhase";
import type { RootState } from "@/store/store";
import type { ScoredRound, TournamentRound } from "@/types";

/** A small summary of the game state, attached to crash reports. */
export type GameCrashContext = {
  phase: GamePhase;
  /** The round being replayed, otherwise null. */
  currentRound: ScoredRound | null;
  /** The selected round while in the tournament, otherwise null. */
  tournamentRound: TournamentRound | null;
  yearId: string;
  teamCount: number;
  weeksPlayed: number;
};

export function summarizeGameState(state: RootState): GameCrashContext {
  const { appState, uiState, tournament, teamStats, regularSeasonRecords } = state;
  return {
    phase: appState.phase,
    currentRound: appState.currentRound,
    tournamentRound: isTournamentPhase(appState.phase) ? uiState.selectedRound : null,
    yearId: tournament.yearId,
    teamCount: Object.values(teamStats.conferenceArrays).reduce(
      (total, teams) => total + teams.length,
      0
    ),
    weeksPlayed: regularSeasonRecords.weeksPlayed,
  };
}
