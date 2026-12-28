import type { CbbdGame } from "@/pipeline/sources/cbbd";
import { TransformError } from "./TransformError";

/** A decided game that counts towards the stats and the ranks. */
export interface CountedGame {
  id: number;
  neutralSite: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homePoints: number;
  awayPoints: number;
}

/**
 * The games that count: final, regular season (CBBD files conference tournaments there), starting
 * at or before `until`, between two Division I teams. A game we can't trust is left out and named
 * in `problems`.
 */
export function selectGames(
  games: CbbdGame[],
  divisionOneIds: ReadonlySet<number>,
  until: string,
): { games: CountedGame[]; problems: string[] } {
  const end = Date.parse(until);
  if (Number.isNaN(end)) throw new TransformError([`"${until}" is not a valid end time`]);

  const counted: CountedGame[] = [];
  const problems: string[] = [];
  const ids = new Set<number>();
  const idByMatchup = new Map<string, number>();

  for (const game of games) {
    const { id, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints } = game;
    const start = Date.parse(game.startDate);
    if (game.status !== "final" || game.seasonType !== "regular" || start > end) continue;
    if (!divisionOneIds.has(homeTeamId) || !divisionOneIds.has(awayTeamId)) continue;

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
      problems.push(`game ${id} is final but has no score`);
    } else if (homePoints === awayPoints) {
      problems.push(`game ${id} is final but tied`);
    } else {
      counted.push({ id, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints });
    }
  }
  return { games: counted, problems };
}
