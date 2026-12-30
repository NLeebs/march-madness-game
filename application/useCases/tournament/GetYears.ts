import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { TeamStatsRepository } from "@/infrastructure/db/TeamStatsRepository";
import { GameDataError } from "@/src/functions/generic/GameDataError";

export interface PlayableYear {
  id: string;
  year: number;
  /** The last US day (YYYY-MM-DD) the stats cover. */
  statsAsOf: string;
  /** The season has its final stats. */
  isComplete: boolean;
}

/** The years a game can be played in, oldest first. */
export async function getYears(): Promise<PlayableYear[]> {
  // Public reference data: no session, so the route can cache it.
  const anonClient = createSupabaseAnonClient();
  const tournamentRepository = new TournamentRepository(anonClient);
  const teamStatsRepository = new TeamStatsRepository(anonClient);

  // allSettled, not all: when both loads fail, report the years error
  // (the primary source) whichever one fails first.
  const [yearsLoad, publishedLoad] = await Promise.allSettled([
    tournamentRepository.getYears(),
    teamStatsRepository.getPublishedYears(),
  ]);
  const years = settled(yearsLoad);
  const published = new Map(settled(publishedLoad).map((entry) => [entry.yearId, entry]));

  // A year is listed only once it has a published stats snapshot.
  const playableYears = years.flatMap(({ id, year }) => {
    const stats = published.get(id);
    return stats ? [{ id, year, statsAsOf: stats.statsAsOf, isComplete: stats.isComplete }] : [];
  });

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
