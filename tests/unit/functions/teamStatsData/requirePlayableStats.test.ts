import { describe, it, expect } from "vitest";
import { requirePlayableStats } from "@/src/functions/teamStatsData";
import { GameDataError } from "@/src/functions/generic";
import type { TeamStats } from "@/models";
import {
  buildDefensiveStats,
  buildOffensiveStats,
  buildTeamStats,
} from "@/tests/factories";

const OFFENSE = [
  "draw-foul-percentage",
  "free-throw-percentage",
  "offensive-rebound-percentage",
  "three-point-percentage",
  "two-point-attempt-percentage",
  "two-point-percentage",
] as const;
const DEFENSE = [
  "cause-turnover-percentage",
  "commit-foul-percentage",
  "defensive-rebound-percentage",
  "opp-three-point-percentage",
  "opp-two-point-percentage",
] as const;
const PERCENTAGES = [
  ...OFFENSE.map((stat) => ["stats-offensive", stat] as const),
  ...DEFENSE.map((stat) => ["stats-defense", stat] as const),
];
const NUMERIC_STRINGS = ["possessions", "rpi", "schedule-strength"] as const;

/** A team whose `group` object holds one bad value. */
const withPercentage = (
  group: "stats-offensive" | "stats-defense",
  stat: string,
  value: unknown
): TeamStats => {
  const team = buildTeamStats();
  return {
    ...team,
    [group]: { ...team[group], [stat]: value },
  } as unknown as TeamStats;
};

const withStat = (stat: string, value: unknown): TeamStats =>
  ({ ...buildTeamStats(), [stat]: value }) as unknown as TeamStats;

const errorFrom = (team: TeamStats): unknown => {
  try {
    requirePlayableStats(team);
  } catch (error) {
    return error;
  }
  return undefined;
};

const expectRejected = (team: TeamStats, stat: string, value: unknown) => {
  const error = errorFrom(team);
  expect(error).toBeInstanceOf(GameDataError);
  expect((error as GameDataError).message).toBe(
    `playGame: Duke has a bad ${stat}: ${String(value)}`
  );
  expect((error as GameDataError).details).toEqual({ team: "Duke", stat, value });
};

describe("requirePlayableStats", () => {
  it("accepts a normal team", () => {
    expect(errorFrom(buildTeamStats())).toBeUndefined();
  });

  it("accepts percentages that are all 0", () => {
    const zeros = (stats: readonly string[]) =>
      Object.fromEntries(stats.map((stat) => [stat, 0]));
    const team = buildTeamStats({
      "stats-offensive": buildOffensiveStats(zeros(OFFENSE)),
      "stats-defense": buildDefensiveStats(zeros(DEFENSE)),
    });
    expect(errorFrom(team)).toBeUndefined();
  });

  describe.each(PERCENTAGES)("%s %s", (group, stat) => {
    it.each([NaN, undefined, null, Infinity, "", "0.3"])("rejects %j", (value) => {
      expectRejected(withPercentage(group, stat, value), stat, value);
    });
  });

  describe.each(NUMERIC_STRINGS)("%s", (stat) => {
    it.each(["70.5", 70.5])("accepts %j", (value) => {
      expect(errorFrom(withStat(stat, value))).toBeUndefined();
    });

    it.each([undefined, null, "", " ", "abc", NaN])("rejects %j", (value) => {
      expectRejected(withStat(stat, value), stat, value);
    });
  });

  it("names the first percentage when the whole group is missing", () => {
    expectRejected(
      withStat("stats-offensive", undefined),
      "draw-foul-percentage",
      undefined
    );
  });
});
