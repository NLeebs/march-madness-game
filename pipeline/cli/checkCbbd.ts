import type { CbbdClient } from "@/pipeline/sources/cbbd";
import { buildTeamSeasonStats } from "@/pipeline/transform";
import { endOfDay } from "./seasonDay";

export type CbbdReader = Pick<CbbdClient, "reserve" | "teams" | "conferences" | "games" | "teamBoxScores">;

/**
 * Builds a season's stats from CBBD without a database, to notice months ahead that its API has
 * changed. Returns the report; throws whatever a refresh would stop for.
 */
export async function checkCbbd(client: CbbdReader, season: number, day: string): Promise<string> {
  const until = endOfDay(day);
  await client.reserve([{ endpoint: "teams", season }, { endpoint: "conferences" }]);
  const teams = await client.teams(season);
  const conferences = await client.conferences();
  const games = await client.games(season, until);
  const boxScores = await client.teamBoxScores(season, until);
  const built = buildTeamSeasonStats({ teams, games, boxScores, until });
  return [
    `# CBBD check: the ${season} season up to ${day}`,
    [
      `- Teams: ${built.teams.length}`,
      `- Conferences: ${conferences.length}`,
      `- Games counted: ${built.gamesCounted}`,
      `- Games left out: ${built.leftOut.length + built.gamesNotFinal}`,
    ].join("\n"),
  ].join("\n\n");
}
