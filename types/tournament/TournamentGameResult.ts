import { GameFlags } from "../utility/game";
import { TournamentRegion } from "./TournamentRegion";

/** A flag is present only when it happened (`overtimes` above 0, `buzzerBeater` true). */
export interface TournamentGameResult extends Partial<GameFlags> {
  region: TournamentRegion | null;
  gameIndex: number;
  winningTeam: string;
  winningScore: number;
  losingScore: number;
  seed?: string | number;
}
