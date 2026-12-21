import { describe, it, expect } from "vitest";
import { compareConferenceMaps } from "@/scripts/stats/lib/parity";
import { expandConferenceMapColours } from "@/scripts/stats/lib/colours";
import type { ConferenceMap } from "@/models/teamData";
import { firebaseTeam, firebaseYear } from "./fixtures";

/** What Supabase gives back for the fixture: the same data with colours expanded. */
const supabaseYear = () => expandConferenceMapColours(firebaseYear());

describe("compareConferenceMaps", () => {
  it("finds equal maps equal regardless of key order", () => {
    const s = supabaseYear();
    const reordered: ConferenceMap = {
      bigTen: s.bigTen,
      acc: { "North Carolina": s.acc["North Carolina"], Duke: { ...s.acc.Duke } },
    };
    expect(compareConferenceMaps(firebaseYear(), reordered)).toEqual({ equal: true, total: 0, differences: [] });
  });

  it("expands 3-digit Firebase colours before comparing", () => {
    const f = firebaseYear();
    expect(f.acc.Duke["secondary-color"]).toBe("#fff");
    expect(compareConferenceMaps(f, supabaseYear()).equal).toBe(true);
  });

  it("reports a changed percentage with conference, team and field path", () => {
    const s = supabaseYear();
    s.acc.Duke["stats-offensive"]["three-point-percentage"] = 0.342;
    expect(compareConferenceMaps(firebaseYear(), s)).toEqual({
      equal: false,
      total: 1,
      differences: ["acc / Duke / stats-offensive.three-point-percentage: 0.341 vs 0.342"],
    });
  });

  it("reports a changed string field with both values", () => {
    const s = supabaseYear();
    s.acc.Duke.possessions = "69.0";
    expect(compareConferenceMaps(firebaseYear(), s).differences).toEqual([
      'acc / Duke / possessions: "69.1" vs "69.0"',
    ]);
  });

  it("reports a missing team and a missing conference once each", () => {
    const s = supabaseYear();
    delete s.acc.Duke;
    delete s.bigTen;
    expect(compareConferenceMaps(firebaseYear(), s).differences.sort()).toEqual([
      "acc / Duke: missing in supabase",
      "bigTen: missing in supabase",
    ]);
  });

  it("reports a team and a conference only in Supabase", () => {
    const s = supabaseYear();
    s.acc.Extra = firebaseTeam("Extra");
    s.wcc = { Gonzaga: firebaseTeam("Gonzaga") };
    expect(compareConferenceMaps(firebaseYear(), s).differences.sort()).toEqual([
      "acc / Extra: missing in firebase",
      "wcc: missing in firebase",
    ]);
  });

  it("counts every difference but lists at most the limit", () => {
    const firebase: ConferenceMap = { acc: {} };
    for (let i = 0; i < 25; i++) firebase.acc[`Team ${i}`] = firebaseTeam(`Team ${i}`);
    const result = compareConferenceMaps(firebase, { acc: {} });
    expect(result.total).toBe(25);
    expect(result.differences).toHaveLength(20);
    expect(compareConferenceMaps(firebase, { acc: {} }, 5).differences).toHaveLength(5);
  });
});
