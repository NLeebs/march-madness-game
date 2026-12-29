import { describe, expect, it } from "vitest";
import { draftPayload } from "@/pipeline/load";
import type { RegistryProgram, RegistryTeam } from "@/pipeline/registry";
import type { TeamSeasonStatsEntry } from "@/pipeline/transform";
import { buildRegistryTeams, buildStoredChecks, buildTeamStatColumns } from "@/tests/factories";

const program = (id: string, cbbd_team_id: number | null): RegistryProgram => ({
  id,
  slug: id,
  name: `Program ${id}`,
  cbbd_team_id,
});
const row = (id: string, program_id: string | null, name: string): RegistryTeam => ({
  ...buildRegistryTeams()[0],
  id,
  program_id,
  name,
});
const entry = (cbbdTeamId: number, possessions: number): TeamSeasonStatsEntry => ({
  cbbdTeamId,
  gamesCounted: 12,
  ...buildTeamStatColumns({ possessions }),
});

const INPUT = {
  season: 2027,
  day: "2027-01-03",
  checks: buildStoredChecks(),
  entries: [entry(11, 70), entry(12, 71)],
  // Names say nothing about who is who.
  programs: [program("b", 12), program("a", 11), program("old", 13), program("unlinked", null)],
  teams: [row("team-b", "b", "Alder"), row("team-a", "a", "Birch")],
};

describe("draftPayload", () => {
  it("matches stats to teams by CBBD id, with only the database's columns", () => {
    expect(draftPayload(INPUT)).toStrictEqual({
      year: 2027,
      source: "cbbd",
      as_of: "2027-01-03",
      checks: INPUT.checks,
      teams: [
        { team_id: "team-a", ...buildTeamStatColumns({ possessions: 70 }) },
        { team_id: "team-b", ...buildTeamStatColumns({ possessions: 71 }) },
      ],
    });
  });

  it("names stats without a team row", () => {
    expect(() => draftPayload({ ...INPUT, entries: [...INPUT.entries, entry(13, 70), entry(99, 70)] })).toThrow(
      /Program old.*CBBD team 99/,
    );
  });

  it("names a team row without stats", () => {
    expect(() =>
      draftPayload({ ...INPUT, teams: [...INPUT.teams, row("team-c", "old", "Cedar"), row("t", null, "Loose")] }),
    ).toThrow(/Cedar.*Loose/);
  });
});
