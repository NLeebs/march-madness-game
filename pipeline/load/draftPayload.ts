import type { SnapshotPayload, StoredChecks } from "@/models/teamRegistry";
import type { RegistryProgram, RegistryTeam } from "@/pipeline/registry";
import type { TeamSeasonStatsEntry } from "@/pipeline/transform";

/**
 * The argument of `ingest_team_stat_snapshot`. Stats and teams meet by CBBD id, never by name.
 * `programs` and `teams` must be read after the team sync, which creates the new ones.
 */
export function draftPayload(input: {
  season: number;
  day: string;
  checks: StoredChecks;
  entries: TeamSeasonStatsEntry[];
  programs: RegistryProgram[];
  teams: RegistryTeam[];
}): SnapshotPayload {
  const { season, day, checks, entries, programs, teams } = input;
  const programByCbbdId = new Map(programs.map((program) => [program.cbbd_team_id, program]));
  const teamByProgram = new Map(teams.map((team) => [team.program_id, team]));

  const matched = new Set<string>();
  const unmatched: string[] = [];
  const stats: SnapshotPayload["teams"] = [];
  for (const { cbbdTeamId, gamesCounted: _gamesCounted, ...columns } of entries) {
    const program = programByCbbdId.get(cbbdTeamId);
    const team = program && teamByProgram.get(program.id);
    if (!team) {
      unmatched.push(program?.name ?? `CBBD team ${cbbdTeamId}`);
      continue;
    }
    matched.add(team.id);
    stats.push({ team_id: team.id, ...columns });
  }
  if (unmatched.length > 0) throw new Error(`stats without a team of ${season}: ${unmatched.join(", ")}`);

  const without = teams.filter((team) => !matched.has(team.id));
  if (without.length > 0) {
    throw new Error(`teams of ${season} without stats: ${without.map((team) => team.name).join(", ")}`);
  }
  return { year: season, source: "cbbd", as_of: day, checks, teams: stats };
}
