import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { ConferenceMap } from "@/models";
import { noServerTiming, type ServerTiming } from "@/utils/api/serverTiming";

export async function getTeamStatisticsByYearId(
  yearId: string,
  timing: ServerTiming = noServerTiming
): Promise<ConferenceMap> {
  const tournamentRepository = new TournamentRepository();
  const teamStatsRepository = new TeamStatsRepository();

  const { year } = await timing.time("year", () =>
    tournamentRepository.getYearById(yearId)
  );
  return timing.time("stats", () =>
    teamStatsRepository.getTeamStatsByYearId(year)
  );
}
