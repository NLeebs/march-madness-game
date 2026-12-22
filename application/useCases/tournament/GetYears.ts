import { YearSupabase } from "@/models/appStatsData";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";

export async function getYears(): Promise<Pick<YearSupabase, "id" | "year">[]> {
  // Public reference data: no session, so the route can cache it.
  const anonClient = createSupabaseAnonClient();
  const tournamentRepository = new TournamentRepository(anonClient);
  const teamStatsRepository = new TeamStatsRepository(anonClient);

  // allSettled, not all: when both loads fail, report the years error
  // (the primary source) whichever one fails first.
  const [yearsLoad, publishedLoad] = await Promise.allSettled([
    tournamentRepository.getYears(),
    teamStatsRepository.getYearIdsWithPublishedSnapshot(),
  ]);
  const years = settled(yearsLoad);
  const publishedYearIds = new Set(settled(publishedLoad));

  // A year is listed only once it has a published stats snapshot.
  return years.filter((year) => publishedYearIds.has(year.id));
}

function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
