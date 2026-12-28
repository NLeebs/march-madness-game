import type { CountedGame } from "./selectGames";

export interface TeamRating {
  rpi: number;
  scheduleStrength: number;
}

interface TeamGame {
  opponentId: number;
  won: boolean;
  /** How much the game counts in the team's own winning percentage. */
  weight: number;
}

/** NCAA weights: a road win or home loss counts 1.4, a home win or road loss 0.6, neutral sites 1. */
function winWeight(neutralSite: boolean, atHome: boolean, won: boolean): number {
  if (neutralSite) return 1;
  return atHome === won ? 0.6 : 1.4;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function scheduleOf(games: CountedGame[]): Map<number, TeamGame[]> {
  const schedule = new Map<number, TeamGame[]>();
  const add = (teamId: number, teamGame: TeamGame) => {
    const teamGames = schedule.get(teamId);
    if (teamGames) teamGames.push(teamGame);
    else schedule.set(teamId, [teamGame]);
  };
  for (const { neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints } of games) {
    const homeWon = homePoints > awayPoints;
    add(homeTeamId, { opponentId: awayTeamId, won: homeWon, weight: winWeight(neutralSite, true, homeWon) });
    add(awayTeamId, { opponentId: homeTeamId, won: !homeWon, weight: winWeight(neutralSite, false, !homeWon) });
  }
  return schedule;
}

/**
 * NCAA RPI = 1/4 WP + 1/2 OWP + 1/4 OOWP, and schedule strength = its opponent part,
 * (2 OWP + OOWP) / 3, by CBBD team id. OWP and OOWP average over games, so an opponent met twice
 * counts twice. NaN for a team whose opponents played nobody else.
 */
export function computeRatings(games: CountedGame[]): Map<number, TeamRating> {
  const schedule = scheduleOf(games);
  const gamesOf = (teamId: number) => schedule.get(teamId) ?? [];

  const winPct = (teamId: number) => {
    const teamGames = gamesOf(teamId);
    const total = teamGames.reduce((sum, { weight }) => sum + weight, 0);
    return teamGames.reduce((sum, { won, weight }) => (won ? sum + weight : sum), 0) / total;
  };

  /** An opponent's unweighted record without its games against `teamId`; none if it has no others. */
  const winPctWithout = (opponentId: number, teamId: number): number[] => {
    const others = gamesOf(opponentId).filter((game) => game.opponentId !== teamId);
    return others.length === 0 ? [] : [others.filter((game) => game.won).length / others.length];
  };

  const owp = new Map(
    [...schedule].map(([teamId, teamGames]) => [
      teamId,
      mean(teamGames.flatMap(({ opponentId }) => winPctWithout(opponentId, teamId))),
    ]),
  );
  const owpOf = (teamId: number) => owp.get(teamId) ?? NaN;

  return new Map(
    [...schedule].map(([teamId, teamGames]) => {
      const opponents = owpOf(teamId);
      const opponentsOpponents = mean(teamGames.map(({ opponentId }) => owpOf(opponentId)));
      return [
        teamId,
        {
          rpi: 0.25 * winPct(teamId) + 0.5 * opponents + 0.25 * opponentsOpponents,
          scheduleStrength: (2 * opponents + opponentsOpponents) / 3,
        },
      ];
    }),
  );
}

/** 1 = the highest value. Values equal to 12 decimals share the better rank (1, 2, 2, 4). */
export function rankByValue(values: Map<number, number>): Map<number, number> {
  const rounded = [...values].map(([id, value]) => [id, Number(value.toFixed(12))] as const);
  const sorted = rounded.map(([, value]) => value).sort((a, b) => b - a);
  const rankOf = new Map<number, number>();
  sorted.forEach((value, index) => {
    if (!rankOf.has(value)) rankOf.set(value, index + 1);
  });
  return new Map(rounded.map(([id, value]) => [id, rankOf.get(value) ?? NaN]));
}
