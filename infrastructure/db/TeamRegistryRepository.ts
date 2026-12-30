import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  syncSeasonTeamsResultSchema,
  type RegistryConference,
  type RegistryProgram,
  type RegistryTeam,
  type SyncSeasonTeamsPayload,
  type SyncSeasonTeamsResult,
} from "@/models/teamRegistry";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import { readAllPages } from "@/infrastructure/db/readAllPages";
import { unsureNote } from "@/infrastructure/db/unsureWrite";

/**
 * The team registry (programs, conferences and a season's teams) for the stats pipeline.
 * Service role, because `sync_season_teams` is executable by it alone. Never import it in the app.
 */
export class TeamRegistryRepository {
  constructor(private readonly supabase: SupabaseClient<Database> = createSupabaseServiceRoleClient()) {}

  async getYear(year: number): Promise<{ id: string; year: number } | null> {
    const { data, error } = await this.supabase.from("years").select("id, year").eq("year", year).maybeSingle();
    if (error) throw new Error("Failed to fetch year: " + error.message);
    return data;
  }

  async hasPublishedSnapshot(yearId: string): Promise<boolean> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select("id")
      .eq("year_id", yearId)
      .eq("status", "published")
      .limit(1);
    if (error) throw new Error("Failed to fetch published snapshots: " + error.message);
    return data.length > 0;
  }

  async getPrograms(): Promise<RegistryProgram[]> {
    return readAllPages<RegistryProgram>((from, to) =>
      this.supabase.from("programs").select("id, slug, name, cbbd_team_id").order("id").range(from, to),
    );
  }

  async getConferences(): Promise<RegistryConference[]> {
    const { data, error } = await this.supabase
      .from("conferences")
      .select("id, key, conference, cbbd_conference_id")
      .order("id");
    if (error) throw new Error("Failed to fetch conferences: " + error.message);
    return data;
  }

  async getTeams(yearId: string): Promise<RegistryTeam[]> {
    return readAllPages<RegistryTeam>((from, to) =>
      this.supabase
        .from("teams")
        .select("id, program_id, name, mascot, primary_color, secondary_color, conference_id, team_logo")
        .eq("year_id", yearId)
        .order("id")
        .range(from, to),
    );
  }

  /** Program id -> its conference key in the latest season before `year`. */
  async getPreviousConferences(year: number): Promise<Map<string, string>> {
    const { data: previous, error } = await this.supabase
      .from("years")
      .select("id")
      .lt("year", year)
      .order("year", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Failed to fetch the previous year: " + error.message);
    if (!previous) return new Map();

    const teams = await readAllPages((from, to) =>
      this.supabase
        .from("teams")
        .select("program_id, conferences(key)")
        .eq("year_id", previous.id)
        .order("id")
        .range(from, to),
    );
    return new Map(
      teams.flatMap(({ program_id, conferences: conference }) =>
        program_id !== null && conference?.key ? [[program_id, conference.key] as const] : [],
      ),
    );
  }

  /** Applies one season's changes in one transaction; returns how many rows each part changed. */
  async syncSeasonTeams(payload: SyncSeasonTeamsPayload): Promise<SyncSeasonTeamsResult> {
    const { data, error, status } = await this.supabase.rpc("sync_season_teams", { payload });
    if (error) {
      throw new Error("Failed to sync season teams: " + error.message + unsureNote(status, "do a dry run to check"));
    }
    const result = syncSeasonTeamsResultSchema.safeParse(data);
    if (!result.success) {
      const [issue] = result.error.issues;
      throw new Error(
        `Failed to read the sync result (the write went through): ${issue.path.join(".")}: ${issue.message}`,
      );
    }
    return result.data;
  }
}
