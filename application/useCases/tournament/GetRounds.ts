import { TournamentRepository } from "@/infrastructure/db/TournamentRepository";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { RoundSupabase } from "@/models/appStatsData";

export async function getRounds(): Promise<Pick<RoundSupabase, "id" | "round_name">[]> {
  // Public reference data: no session, so the route can cache it.
  const tournamentRepository = new TournamentRepository(createSupabaseAnonClient());
  const rounds = await tournamentRepository.getRounds();
  return rounds;
}
