import { describe, it, expectTypeOf } from "vitest";
import type { Tables, TablesInsert } from "@/types/database";
import type * as M from "@/models/appStatsData";
import type { RegistryConference, RegistryProgram, RegistryTeam } from "@/models/teamRegistry";
import type { QueryData, SupabaseClient } from "@supabase/supabase-js";
import {
  TEAM_SEASON_STATS_SELECT,
  type TeamSeasonStatsRow,
} from "@/models/teamData";
import type { Database } from "@/types/database";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";

describe("models match the generated database types", () => {
  it("table models are the generated Row types", () => {
    expectTypeOf<M.UserTotalStatsSupabase>().toEqualTypeOf<Tables<"user_total_stats">>();
    expectTypeOf<M.ConferenceSupabase>().toEqualTypeOf<Tables<"conferences">>();
    expectTypeOf<M.GameSupabase>().toEqualTypeOf<Tables<"tournament_games">>();
    expectTypeOf<M.PickSupabase>().toEqualTypeOf<Tables<"user_picks">>();
    expectTypeOf<M.BracketSupabase>().toEqualTypeOf<Tables<"user_brackets">>();
    expectTypeOf<M.BracketScoringRuleSupabase>().toEqualTypeOf<Tables<"tournament_scoring_rules">>();
    expectTypeOf<M.ProfileSupabase>().toEqualTypeOf<Tables<"profiles">>();
    expectTypeOf<M.RoundSupabase>().toEqualTypeOf<Tables<"rounds">>();
    expectTypeOf<M.TeamSupabase>().toEqualTypeOf<Tables<"teams">>();
    expectTypeOf<M.YearSupabase>().toEqualTypeOf<Tables<"years">>();
    expectTypeOf<M.ProgramSupabase>().toEqualTypeOf<Tables<"programs">>();
    expectTypeOf<M.TeamStatSnapshotSupabase>().toEqualTypeOf<Tables<"team_stat_snapshots">>();
    expectTypeOf<M.TeamSeasonStatsSupabase>().toEqualTypeOf<Tables<"team_season_stats">>();
  });
  it("team registry rows are picks of the generated Row types", () => {
    expectTypeOf<Tables<"programs">>().toMatchTypeOf<RegistryProgram>();
    expectTypeOf<Tables<"conferences">>().toMatchTypeOf<RegistryConference>();
    expectTypeOf<Tables<"teams">>().toMatchTypeOf<RegistryTeam>();
  });
  it("insert models are the generated Insert types", () => {
    expectTypeOf<M.BracketInsertSupabase>().toEqualTypeOf<TablesInsert<"user_brackets">>();
    expectTypeOf<M.GameInsertSupabase>().toEqualTypeOf<TablesInsert<"tournament_games">>();
  });
  it("every RPC row fits the model its repository returns", () => {
    // TeamRepository -> TeamPerformanceSupabase
    expectTypeOf<M.RpcRow<"get_top_performing_teams_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_top_performing_non_power_conference_teams_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_top_picked_teams_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_that_caused_most_upsets_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_most_upset_teams_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_championships_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_finals_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_final_four_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_elite_eight_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_sweet_sixteen_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_second_round_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_teams_with_most_tournament_appearances_by_year">>().toMatchTypeOf<M.TeamPerformanceSupabase>();
    // ConferenceRepository -> ConferencePerformanceSupabase
    expectTypeOf<M.RpcRow<"get_top_performing_conferences_by_year">>().toMatchTypeOf<M.ConferencePerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_top_performing_non_power_conferences_by_year">>().toMatchTypeOf<M.ConferencePerformanceSupabase>();
    expectTypeOf<M.RpcRow<"get_top_picked_conferences_by_year">>().toMatchTypeOf<M.ConferencePerformanceSupabase>();
    // PickRepository -> TeamPickCountSupabase
    expectTypeOf<M.RpcRow<"get_top_picked_teams_for_user_and_year">>().toMatchTypeOf<M.TeamPickCountSupabase>();
    // SeedRepository -> SeedPerformanceSupabase
    expectTypeOf<M.RpcRow<"get_seed_matchup_upset_percentages_by_year_and_round">>().toMatchTypeOf<M.SeedPerformanceSupabase>();
  });
  it("persist_bracket takes the PersistBracketPayload model and returns the bracket id", () => {
    type PersistBracket = Database["public"]["Functions"]["persist_bracket"];
    expectTypeOf<{ payload: M.PersistBracketPayload }>().toMatchTypeOf<PersistBracket["Args"]>();
    expectTypeOf<PersistBracket["Returns"]>().toEqualTypeOf<string>();
  });
  it("TEAM_SEASON_STATS_SELECT returns TeamSeasonStatsRow", () => {
    // Never called: only its type is checked. One-way on purpose: the query types `teams` as
    // never null (team_id is not null); the mapper's row type keeps `| null` so its guard is typed.
    function query() {
      return createSupabaseServiceRoleClient().from("team_season_stats").select(TEAM_SEASON_STATS_SELECT);
    }
    expectTypeOf<QueryData<ReturnType<typeof query>>[number]>().toMatchTypeOf<TeamSeasonStatsRow>();
  });
  it("Supabase clients are typed with Database", () => {
    expectTypeOf<ReturnType<typeof createSupabaseServiceRoleClient>>().toEqualTypeOf<SupabaseClient<Database>>();
    expectTypeOf(supabase).toEqualTypeOf<SupabaseClient<Database>>();
  });
});
