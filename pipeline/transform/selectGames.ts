import type { CbbdGame } from "@/pipeline/sources/cbbd";
import { TransformError } from "./TransformError";

/** A decided game that counts towards the stats and the ranks. */
export interface CountedGame {
  id: number;
  startDate: string;
  neutralSite: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homePoints: number;
  awayPoints: number;
}

/** A final game whose score or box score isn't complete yet: a later run picks it up. */
export interface LeftOutGame {
  id: number;
  startDate: string;
  homeTeamId: number;
  awayTeamId: number;
  reason: string;
}

/**
 * The games that count: final, regular season (CBBD files conference tournaments there), starting
 * at or before `until`, between two Division I teams. A game without a score yet is in `leftOut`;
 * one that contradicts itself or another is named in `problems`. `gamesNotFinal` is how many more would count, had CBBD marked them final: they
 * should have started, but are still listed as scheduled or in progress, so the season may be incomplete.
 */
export function selectGames(
  games: CbbdGame[],
  divisionOneIds: ReadonlySet<number>,
  until: string,
): { games: CountedGame[]; leftOut: LeftOutGame[]; problems: string[]; gamesNotFinal: number } {
  const end = Date.parse(until);
  if (Number.isNaN(end)) throw new TransformError([`"${until}" is not a valid end time`]);

  const counted: CountedGame[] = [];
  const leftOut: LeftOutGame[] = [];
  const problems: string[] = [];
  let gamesNotFinal = 0;
  const ids = new Set<number>();
  const idByMatchup = new Map<string, number>();

  for (const game of games) {
    const { id, startDate, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints } = game;
    const start = Date.parse(startDate);
    if (game.seasonType !== "regular" || start > end) continue;
    if (!divisionOneIds.has(homeTeamId) || !divisionOneIds.has(awayTeamId)) continue;
    if (game.status === "scheduled" || game.status === "in_progress") gamesNotFinal++;
    if (game.status !== "final") continue;

    if (ids.has(id)) {
      problems.push(`game ${id} is listed twice`);
      continue;
    }
    ids.add(id);

    const matchup = [start, ...[homeTeamId, awayTeamId].sort((a, b) => a - b)].join("/");
    const sameGame = idByMatchup.get(matchup);
    if (sameGame !== undefined) {
      problems.push(`games ${sameGame} and ${id} have the same teams and start time`);
      continue;
    }
    idByMatchup.set(matchup, id);

    if (homePoints === null || awayPoints === null) {
      leftOut.push({ id, startDate, homeTeamId, awayTeamId, reason: "no final score yet" });
    } else if (homePoints === awayPoints) {
      problems.push(`game ${id} is final but tied`);
    } else {
      counted.push({ id, startDate, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints });
    }
  }
  return { games: counted, leftOut, problems, gamesNotFinal };
}
