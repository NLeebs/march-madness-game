export interface GameResult {
  favoredTeam: string;
  underdogTeam: string;
  favoredScore: number;
  underdogScore: number;
  favoredRPI: number;
  underdogRPI: number;
}

/** How a game ended, for the bracket's badge. */
export interface GameFlags {
  /** Overtime periods played; 0 when the game ended in regulation. */
  overtimes: number;
  /** The winner was tied or behind, and won on a two or three from the last possession. */
  buzzerBeater: boolean;
}

export type PlayedGame = GameResult & GameFlags;
