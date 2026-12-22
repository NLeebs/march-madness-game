import db from "@/src/firebase/config";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { ConferenceMap } from "@/models";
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

  async getYearIdsWithPublishedSnapshot(): Promise<string[]> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select("year_id")
      .eq("status", "published");
    if (error) throw new Error("Failed to fetch years with published stats: " + error.message);
    return [...new Set((data ?? []).map((row) => row.year_id))];
  }

  async getYears(): Promise<string[]> {
    const teamStatsCollection = collection(db, "team-statistics");
    const teamStatsSnapshot = await getDocs(teamStatsCollection);

    if (teamStatsSnapshot.empty) {
      throw new Error("Error fetching team statistics years from Firebase");
    }

    return teamStatsSnapshot.docs.map((doc) => doc.id);
  }

  async getTeamStatsByYearId(year: number): Promise<ConferenceMap> {
    const teamStatsRef = doc(db, "team-statistics", `${year}`);
    const teamStatsSnapshot = await getDoc(teamStatsRef);

    if (teamStatsSnapshot.exists()) {
      return teamStatsSnapshot.data() as ConferenceMap;
    } else {
      throw new Error(
        `Error fetching team statistics by year from Firebase: ${year}`
      );
    }
  }
}
