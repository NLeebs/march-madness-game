import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import { readAllPages } from "@/infrastructure/db/readAllPages";
import { unsureNote } from "@/infrastructure/db/unsureWrite";
import type { TeamStatSnapshotSupabase } from "@/models/appStatsData";
import type { SnapshotInfo, SnapshotPayload, TeamStatColumns } from "@/models/teamRegistry";
import type { Database } from "@/types/database";

const SNAPSHOT_SELECT =
  "id, year_id, source, as_of, status, is_final, checks, created_at, published_at, years(year)" as const;
const STATS_SELECT =
  "team_id, possessions, rpi_rank, schedule_strength_rank, three_point_pct, two_point_pct, free_throw_pct, two_point_attempt_pct, offensive_rebound_pct, draw_foul_pct, defensive_rebound_pct, opp_three_point_pct, opp_two_point_pct, cause_turnover_pct, commit_foul_pct, teams(programs(cbbd_team_id))" as const;

const CHECK = "check with stats:report";

/**
 * Stats snapshots for the stats pipeline, drafts included. Service role, because drafts are hidden
 * from every client and the write functions are executable by it alone. Never import it in the app.
 */
export class TeamStatSnapshotRepository {
  constructor(private readonly supabase: SupabaseClient<Database> = createSupabaseServiceRoleClient()) {}

  /** A year's snapshots: the newest `asOf` first, then the newest `createdAt`. */
  async listSnapshots(yearId: string): Promise<SnapshotInfo[]> {
    const rows = await readAllPages<SnapshotRow>((from, to) =>
      this.supabase
        .from("team_stat_snapshots")
        .select(SNAPSHOT_SELECT)
        .eq("year_id", yearId)
        .order("as_of", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    );
    return rows.map(snapshotInfo);
  }

  async getSnapshot(id: string): Promise<SnapshotInfo | null> {
    const { data, error } = await this.supabase
      .from("team_stat_snapshots")
      .select(SNAPSHOT_SELECT)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error("Failed to fetch snapshot: " + error.message);
    return data && snapshotInfo(data);
  }

  /** A snapshot's stats by the teams' CBBD id. */
  async getStatsByCbbdId(snapshotId: string): Promise<Map<number, TeamStatColumns>> {
    const rows = await readAllPages((from, to) =>
      this.supabase
        .from("team_season_stats")
        .select(STATS_SELECT)
        .eq("snapshot_id", snapshotId)
        .order("team_id")
        .range(from, to),
    );
    return new Map(
      rows.map(({ team_id, teams, ...stats }) => {
        const cbbdTeamId = teams.programs?.cbbd_team_id ?? null;
        if (cbbdTeamId === null) throw new Error(`Failed to read stats: team ${team_id} has no CBBD id`);
        return [cbbdTeamId, numbersOf(stats)];
      }),
    );
  }

  /** Saves a draft, replacing one of the same season and day, and returns its id. */
  async ingest(payload: SnapshotPayload): Promise<string> {
    const { data, error, status } = await this.supabase.rpc("ingest_team_stat_snapshot", { payload });
    if (error) throw new Error("Failed to save the snapshot: " + error.message + unsureNote(status, CHECK));
    return data;
  }

  /** Makes a draft the season's live snapshot; with `final`, its last one. */
  async publish(snapshotId: string, final: boolean): Promise<void> {
    const { error, status } = await this.supabase.rpc("publish_team_stat_snapshot", {
      p_snapshot_id: snapshotId,
      p_final: final,
    });
    if (error) throw new Error("Failed to publish the snapshot: " + error.message + unsureNote(status, CHECK));
  }
}

type SnapshotRow = TeamStatSnapshotSupabase & { years: { year: number } };

function snapshotInfo(row: SnapshotRow): SnapshotInfo {
  const { source, status } = row;
  if (source !== "cbbd" && source !== "teamrankings") throw new Error(`snapshot ${row.id}: unknown source ${source}`);
  if (status !== "draft" && status !== "published") throw new Error(`snapshot ${row.id}: unknown status ${status}`);
  return {
    id: row.id,
    yearId: row.year_id,
    year: row.years.year,
    source,
    asOf: row.as_of,
    status,
    isFinal: row.is_final,
    checks: row.checks,
    createdAt: row.created_at,
    publishedAt: row.published_at,
  };
}

/** PostgREST may send a `numeric` as text; the generated types call it a number either way. */
function numbersOf(stats: TeamStatColumns): TeamStatColumns {
  const numbers = { ...stats };
  // cast: Object.keys loses the key type
  for (const name of Object.keys(stats) as (keyof TeamStatColumns)[]) numbers[name] = Number(stats[name]);
  return numbers;
}
