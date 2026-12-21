import type { Tables } from "@/types/database";
import type { ConferenceMap, TeamStats } from "@/models/teamData";

/** A `teams` row as read with `select("*, conferences(key)")`. */
export type SupabaseTeam = Tables<"teams"> & { conferences: { key: string | null } | null };

export interface MatchedTeam {
  conferenceKey: string;
  name: string;
  team: SupabaseTeam;
  stats: TeamStats;
}

export interface MatchResult {
  matched: MatchedTeam[];
  /** Entries are "conferenceKey / name". */
  onlyInFirebase: string[];
  onlyInSupabase: string[];
  duplicates: string[];
}

function label(conferenceKey: string | null, name: string): string {
  return `${conferenceKey ?? "(no conference)"} / ${name}`;
}

/** Pairs each Firebase team with the one Supabase row of the same (conference key, name). */
export function matchTeams(firebase: ConferenceMap, teams: SupabaseTeam[]): MatchResult {
  const byLabel = new Map<string, SupabaseTeam>();
  const duplicates: string[] = [];
  for (const team of teams) {
    const key = label(team.conferences?.key ?? null, team.name);
    if (byLabel.has(key)) duplicates.push(key);
    else byLabel.set(key, team);
  }

  const matched: MatchedTeam[] = [];
  const onlyInFirebase: string[] = [];
  for (const [conferenceKey, conferenceTeams] of Object.entries(firebase)) {
    for (const [name, stats] of Object.entries(conferenceTeams)) {
      const key = label(conferenceKey, name);
      const team = byLabel.get(key);
      if (!team) {
        onlyInFirebase.push(key);
        continue;
      }
      byLabel.delete(key);
      matched.push({ conferenceKey, name, team, stats });
    }
  }
  return { matched, onlyInFirebase, onlyInSupabase: [...byLabel.keys()], duplicates };
}
