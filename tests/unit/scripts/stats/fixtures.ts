import type { ConferenceMap, TeamStats } from "@/models/teamData";
import type { MatchedTeam, SupabaseTeam } from "@/scripts/stats/lib/matchTeams";

/** A Firebase team as stored: strings for possessions and ranks, raw colours. */
export function firebaseTeam(name: string, overrides: Partial<TeamStats> = {}): TeamStats {
  return {
    name,
    logo: `https://logo/${name}.png`,
    mascot: `${name} Mascot`,
    possessions: "69.1",
    rpi: "178",
    "schedule-strength": "42",
    "primary-color": "#001A57",
    "secondary-color": "#fff",
    "stats-offensive": {
      "three-point-percentage": 0.341,
      "two-point-percentage": 0.512,
      "free-throw-percentage": 0.733,
      "two-point-attempt-percentage": 0.604,
      "offensive-rebound-percentage": 0.287,
      "draw-foul-percentage": 0.311,
    },
    "stats-defense": {
      "defensive-rebound-percentage": 0.722,
      "opp-three-point-percentage": 0.329,
      "opp-two-point-percentage": 0.488,
      "cause-turnover-percentage": 0.176,
      "commit-foul-percentage": 0.298,
    },
    ...overrides,
  };
}

/** Two conferences, three teams. */
export function firebaseYear(): ConferenceMap {
  return {
    acc: { Duke: firebaseTeam("Duke"), "North Carolina": firebaseTeam("North Carolina") },
    bigTen: { Purdue: firebaseTeam("Purdue", { "secondary-color": null }) },
  };
}

export function supabaseTeam(
  name: string,
  conferenceKey: string | null,
  overrides: Partial<SupabaseTeam> = {},
): SupabaseTeam {
  return {
    id: `id-${name}`,
    name,
    year_id: "year-2026",
    conference_id: `conf-${conferenceKey}`,
    team_logo: `https://logo/${name}.png`,
    program_id: `prog-${name}`,
    mascot: null,
    primary_color: null,
    secondary_color: null,
    created_at: "2026-01-01T00:00:00Z",
    conferences: { key: conferenceKey },
    ...overrides,
  };
}

export function matched(
  conferenceKey: string,
  stats: TeamStats,
  team: Partial<SupabaseTeam> = {},
): MatchedTeam {
  return { conferenceKey, name: stats.name, team: supabaseTeam(stats.name, conferenceKey, team), stats };
}
