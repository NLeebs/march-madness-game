import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import type { PersistBracketPayload } from "@/models/appStatsData";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/**
 * The only service-role repository: `persist_bracket` is executable by
 * service_role alone. Every read goes through the session client instead.
 */
export class BracketPersistenceRepository {
  private supabase: SupabaseClient<Database>;

  constructor() {
    this.supabase = createSupabaseServiceRoleClient();
  }

  /** Saves a bracket, its 67 games and 63 picks in one transaction; returns the bracket id. */
  async persistBracket(payload: PersistBracketPayload): Promise<string> {
    const { data, error } = await this.supabase.rpc("persist_bracket", {
      payload,
    });

    if (error) {
      throw new Error("Failed to persist bracket: " + error.message);
    }

    return data;
  }
}
