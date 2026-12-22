import { YearSupabase } from "@/models/appStatsData";
import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { GameDataError } from "@/src/functions/generic/GameDataError";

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
  const playableYears = years.filter((year) => publishedYearIds.has(year.id));

  // RLS hides rows without an error, so an empty result can mean a fault.
  // Throw: the route caches a success, and an empty list leaves Start stuck loading.
  if (years.length > 0 && playableYears.length === 0) {
    throw new GameDataError("No year has published team stats", { years: years.length });
  }
  return playableYears;
}

function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}
