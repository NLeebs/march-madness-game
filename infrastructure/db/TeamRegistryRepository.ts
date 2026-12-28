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

/**
 * Statuses that don't say whether the database committed: 0 is no response at all,
 * the others are a gateway answering for it.
 */
const UNSURE_STATUSES = [0, 502, 503, 504];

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

  /**
   * What earlier seasons say about each program (by id): its latest logo from any of them,
   * and its conference key in the latest one.
   */
  async getPreviousSeason(
    year: number,
  ): Promise<{ logos: Map<string, string>; conferences: Map<string, string> }> {
    const logos = new Map<string, string>();
    const conferences = new Map<string, string>();
    const years = await readAllPages((from, to) =>
      this.supabase.from("years").select("id, year").lt("year", year).order("year").range(from, to),
    );
    if (years.length === 0) return { logos, conferences };

    const teams = await readAllPages((from, to) =>
      this.supabase
        .from("teams")
        .select("year_id, program_id, team_logo, conferences(key)")
        .in(
          "year_id",
          years.map(({ id }) => id),
        )
        .order("id")
        .range(from, to),
    );
    const yearOf = new Map(years.map(({ id, year: value }) => [id, value]));
    const latestYear = Math.max(...yearOf.values());
    const logoYears = new Map<string, number>();
    for (const { year_id, program_id, team_logo, conferences: conference } of teams) {
      const teamYear = yearOf.get(year_id);
      if (program_id === null || teamYear === undefined) continue;
      if (team_logo !== null && teamYear > (logoYears.get(program_id) ?? -Infinity)) {
        logos.set(program_id, team_logo);
        logoYears.set(program_id, teamYear);
      }
      if (teamYear === latestYear && conference?.key) conferences.set(program_id, conference.key);
    }
    return { logos, conferences };
  }

  /** Applies one season's changes in one transaction; returns how many rows each part changed. */
  async syncSeasonTeams(payload: SyncSeasonTeamsPayload): Promise<SyncSeasonTeamsResult> {
    const { data, error, status } = await this.supabase.rpc("sync_season_teams", { payload });
    if (error) {
      const unsure = UNSURE_STATUSES.includes(status)
        ? " (the write may have gone through; do a dry run to check)"
        : "";
      throw new Error("Failed to sync season teams: " + error.message + unsure);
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
