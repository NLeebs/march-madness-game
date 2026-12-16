import { GameFlags } from "../utility/game";

/** The flags are set only on the winner of a played game, and only when they happened. */
export type TournamentTeam = Partial<GameFlags> & {
  team: string;
  /** A number in the bracket the game builds (`createMatchupsFromSeededArr`); fixtures and picks use strings. */
  seed: string | number;
  win?: boolean;
  score?: number;
  /** Set by `recordRoundScore`: whether the player picked this team for this slot. */
  selected?: boolean;
};
