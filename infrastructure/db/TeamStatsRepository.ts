import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { TEAM_SEASON_STATS_SELECT, type TeamSeasonStatsRow } from "@/models/teamData";
import { GameDataError } from "@/src/functions/generic/GameDataError";
import { createSupabaseAnonClient } from "@/infrastructure/db/supabaseAnon";
import { readAllPages } from "@/infrastructure/db/readAllPages";

export class TeamStatsRepository {
  constructor(private readonly supabase: SupabaseClient<Database> = createSupabaseAnonClient()) {}

  async getLatestPublishedSnapshotId(yearId: string): Promise<string | null> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select("id")
      .eq("year_id", yearId)
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Failed to fetch latest published snapshot: " + error.message);
    return data?.id ?? null;
  }

  async getPublishedSnapshot(snapshotId: string): Promise<{ id: string; yearId: string } | null> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select("id, year_id")
      .eq("id", snapshotId)
      .eq("status", "published")
      .maybeSingle();
    if (error) throw new Error("Failed to fetch published snapshot: " + error.message);
    return data ? { id: data.id, yearId: data.year_id } : null;
  }

  async getSnapshotStatsRows(snapshotId: string): Promise<TeamSeasonStatsRow[]> {
    const rows = await readAllPages<TeamSeasonStatsRow>((from, to) =>
      this.supabase
        .from("team_season_stats")
        .select(TEAM_SEASON_STATS_SELECT)
        .eq("snapshot_id", snapshotId)
        .order("team_id")
        .range(from, to),
    );
    if (rows.length === 0) {
      throw new GameDataError("Published snapshot has no stats rows", { snapshotId });
    }
    return rows;
  }

  /** Each year with published stats, once, described by the snapshot the game uses (see getLatestPublishedSnapshotId). */
  async getPublishedYears(): Promise<{ yearId: string; statsAsOf: string; isComplete: boolean }[]> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select("year_id, as_of, is_final")
      .eq("status", "published")
      .order("published_at", { ascending: false });
    if (error) throw new Error("Failed to fetch years with published stats: " + error.message);
    const years = new Map<string, { yearId: string; statsAsOf: string; isComplete: boolean }>();
    for (const { year_id, as_of, is_final } of data ?? []) {
      if (!years.has(year_id)) years.set(year_id, { yearId: year_id, statsAsOf: as_of, isComplete: is_final });
    }
    return [...years.values()];
  }
}
