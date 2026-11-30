import { describe, it, expect } from "vitest";
import {
  requireConferenceMap,
  requireTeamStats,
} from "@/src/functions/teamStatsData/requireTeamStats";
import { GameDataError } from "@/src/functions/generic";
import { buildConferenceMap } from "@/tests/factories";

const stats = buildConferenceMap({ ACC: { Duke: {} } });
const confArrs = { ACC: ["Duke"] };

describe("requireConferenceMap", () => {
  it("returns the map when the stats are loaded", () => {
    expect(requireConferenceMap(stats)).toBe(stats);
  });

  it("throws GameDataError when the stats are not loaded", () => {
    expect(() => requireConferenceMap(undefined)).toThrow(GameDataError);
    expect(() => requireConferenceMap(undefined)).toThrow(
      "requireConferenceMap: team stats are not loaded"
    );
  });
});

describe("requireTeamStats", () => {
  it("returns the team's stats", () => {
    expect(requireTeamStats(stats, confArrs, "Duke")).toBe(stats.ACC.Duke);
  });

  it("throws GameDataError when the stats are not loaded", () => {
    expect(() => requireTeamStats(undefined, confArrs, "Duke")).toThrow(
      "requireTeamStats: team has no stats"
    );
  });

  it("throws GameDataError naming a team that is in no conference", () => {
    let caught: unknown;
    try {
      requireTeamStats(stats, confArrs, "Nowhere");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(GameDataError);
    expect((caught as GameDataError).message).toBe(
      "requireTeamStats: team has no stats"
    );
    expect((caught as GameDataError).details).toMatchObject({ team: "Nowhere" });
  });

  it("throws GameDataError when the conference lacks the team's stats", () => {
    expect(() =>
      requireTeamStats(stats, { ACC: ["Duke", "UNC"] }, "UNC")
    ).toThrow(GameDataError);
  });
});
