import { describe, it, expect } from "vitest";
import {
  mapTeamSeasonStatsToConferenceMap,
  type TeamSeasonStatsRow,
} from "@/application/mappers/mapTeamSeasonStatsToConferenceMap";
import { GameDataError } from "@/src/functions/generic/GameDataError";
import type { ConferenceMap } from "@/models/teamData";

type TeamPart = NonNullable<TeamSeasonStatsRow["teams"]>;

function row(
  teamId: string,
  conferenceKey: string | null,
  team: Partial<TeamPart> = {},
  stats: Partial<TeamSeasonStatsRow> = {},
): TeamSeasonStatsRow {
  return {
    snapshot_id: "snap-1",
    team_id: teamId,
    possessions: 69.1,
    rpi_rank: 178,
    schedule_strength_rank: 42,
    three_point_pct: 0.341,
    two_point_pct: 0.512,
    free_throw_pct: 0.733,
    two_point_attempt_pct: 0.604,
    offensive_rebound_pct: 0.287,
    draw_foul_pct: 0.311,
    defensive_rebound_pct: 0.722,
    opp_three_point_pct: 0.329,
    opp_two_point_pct: 0.488,
    cause_turnover_pct: 0.176,
    commit_foul_pct: 0.298,
    ...stats,
    teams: {
      name: teamId.toUpperCase(),
      team_logo: `https://logo/${teamId}.png`,
      mascot: `${teamId} mascot`,
      primary_color: "#001a57",
      secondary_color: "#ffffff",
      conferences: conferenceKey === null ? { key: null } : { key: conferenceKey },
      ...team,
    },
  };
}

const expectedStats = {
  possessions: "69.1",
  rpi: "178",
  "schedule-strength": "42",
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
};

function expectedTeam(teamId: string) {
  return {
    name: teamId.toUpperCase(),
    logo: `https://logo/${teamId}.png`,
    mascot: `${teamId} mascot`,
    "primary-color": "#001a57",
    "secondary-color": "#ffffff",
    ...expectedStats,
  };
}

function thrown(fn: () => unknown): GameDataError {
  try {
    fn();
  } catch (e) {
    if (e instanceof GameDataError) return e;
    throw e;
  }
  throw new Error("expected a GameDataError");
}

describe("mapTeamSeasonStatsToConferenceMap", () => {
  it("maps every field of a two-conference fixture", () => {
    const result = mapTeamSeasonStatsToConferenceMap([
      row("duke", "acc"),
      row("unc", "acc"),
      row("purdue", "bigTen"),
    ]);
    const expected: ConferenceMap = {
      acc: { DUKE: expectedTeam("duke"), UNC: expectedTeam("unc") },
      bigTen: { PURDUE: expectedTeam("purdue") },
    };
    expect(result).toEqual(expected);
  });

  it("formats possessions with one decimal and ranks as strings", () => {
    const result = mapTeamSeasonStatsToConferenceMap([
      row("duke", "acc", {}, { possessions: 69, rpi_rank: 178, schedule_strength_rank: 7 }),
      row("unc", "acc", {}, { possessions: 69.1 }),
    ]);
    expect(result.acc.DUKE.possessions).toBe("69.0");
    expect(result.acc.DUKE.rpi).toBe("178");
    expect(result.acc.DUKE["schedule-strength"]).toBe("7");
    expect(result.acc.UNC.possessions).toBe("69.1");
  });

  it("accepts numeric strings as PostgREST may send them", () => {
    const asStrings = {
      possessions: "69.1",
      three_point_pct: "0.341",
      rpi_rank: "178",
    } as unknown as Partial<TeamSeasonStatsRow>;
    const fromStrings = mapTeamSeasonStatsToConferenceMap([row("duke", "acc", {}, asStrings)]);
    const fromNumbers = mapTeamSeasonStatsToConferenceMap([row("duke", "acc")]);
    expect(fromStrings).toEqual(fromNumbers);
    expect(fromStrings.acc.DUKE["stats-offensive"]["three-point-percentage"]).toBe(0.341);
  });

  it("keeps a null secondary colour", () => {
    const result = mapTeamSeasonStatsToConferenceMap([row("mizzou", "sec", { secondary_color: null })]);
    expect(result.sec.MIZZOU["secondary-color"]).toBeNull();
  });

  it("throws GameDataError when the row has no team", () => {
    const bad: TeamSeasonStatsRow = { ...row("duke", "acc"), teams: null };
    const e = thrown(() => mapTeamSeasonStatsToConferenceMap([bad]));
    expect(e.details).toEqual({ teamId: "duke", field: "teams" });
  });

  it("throws GameDataError when the team has no conference key", () => {
    const e = thrown(() => mapTeamSeasonStatsToConferenceMap([row("duke", null)]));
    expect(e.details).toEqual({ teamId: "duke", field: "conferences.key" });
  });

  it("throws GameDataError when the team has no conference at all", () => {
    const e = thrown(() => mapTeamSeasonStatsToConferenceMap([row("duke", "acc", { conferences: null })]));
    expect(e.details).toEqual({ teamId: "duke", field: "conferences.key" });
  });

  it.each([
    ["team_logo", { team_logo: null }],
    ["mascot", { mascot: null }],
    ["primary_color", { primary_color: null }],
  ] as const)("throws GameDataError when %s is missing", (field, team) => {
    const e = thrown(() => mapTeamSeasonStatsToConferenceMap([row("duke", "acc", team)]));
    expect(e.details).toEqual({ teamId: "duke", field });
  });

  it("throws GameDataError on two rows with the same conference and team name", () => {
    const e = thrown(() =>
      mapTeamSeasonStatsToConferenceMap([row("duke", "acc"), row("duke-2", "acc", { name: "DUKE" })]),
    );
    expect(e.details).toEqual({ conference: "acc", team: "DUKE" });
  });
});
