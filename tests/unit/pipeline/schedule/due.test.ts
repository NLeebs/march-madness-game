// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SnapshotInfo } from "@/models/teamRegistry";
import { isFirstMorning, latestDueDay, selectionSunday, whatIsDue } from "@/pipeline/schedule";

const at = (time: string) => new Date(`${time.replace(" ", "T")}:00.000Z`);

function snapshot(asOf: string, overrides: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    id: `s-${asOf}`,
    yearId: "y2027",
    year: 2027,
    source: "cbbd",
    asOf,
    status: "published",
    isFinal: false,
    checks: null,
    createdAt: `${asOf}T11:17:00Z`,
    publishedAt: `${asOf}T11:17:01Z`,
    ...overrides,
  };
}

it("selectionSunday is the Sunday before the third Thursday of March", () => {
  expect([2022, 2023, 2024, 2025, 2026, 2027, 2028].map(selectionSunday)).toEqual([
    "2022-03-13",
    "2023-03-12",
    "2024-03-17",
    "2025-03-16",
    "2026-03-15",
    "2027-03-14",
    "2028-03-12",
  ]);
});

describe("latestDueDay", () => {
  it.each([
    ["2027-01-01 09:59", 2026, "2026-03-15", true],
    ["2027-01-01 10:00", 2027, "2026-12-31", false],
    ["2027-01-04 09:59", 2027, "2026-12-31", false],
    ["2027-01-04 10:00", 2027, "2027-01-03", false],
    ["2027-01-08 11:17", 2027, "2027-01-03", false],
    ["2027-03-15 09:59", 2027, "2027-03-07", false],
    ["2027-03-15 10:00", 2027, "2027-03-14", true],
    ["2027-07-01 11:17", 2027, "2027-03-14", true],
  ])("at %s", (now, season, day, final) => {
    expect(latestDueDay(at(now))).toEqual({ season, day, final });
  });
});

describe("whatIsDue", () => {
  const TUESDAY = at("2027-01-05 11:17");
  const JAN_3 = { season: 2027, day: "2027-01-03", final: false };

  it.each<[string, SnapshotInfo[]]>([
    ["no snapshots", []],
    ["only a draft of the day", [snapshot("2027-01-03", { status: "draft", publishedAt: null })]],
    ["a published one of an earlier day", [snapshot("2026-12-31")]],
    ["TeamRankings' own of the day", [snapshot("2027-01-03", { source: "teamrankings" })]],
  ])("is the day with %s", (_case, snapshots) => {
    expect(whatIsDue(TUESDAY, snapshots)).toEqual(JAN_3);
  });

  it.each<[string, SnapshotInfo[]]>([
    ["a published one of the day", [snapshot("2027-01-03")]],
    ["one of a later day, published by hand", [snapshot("2027-01-04")]],
    ["a final one of any source", [snapshot("2026-12-31", { source: "teamrankings", isFinal: true })]],
  ])("is nothing with %s", (_case, snapshots) => {
    expect(whatIsDue(TUESDAY, snapshots)).toBeNull();
  });

  it("is the final until the season has one", () => {
    const now = at("2027-03-16 11:17");
    expect(whatIsDue(now, [snapshot("2027-03-14")])).toEqual({ season: 2027, day: "2027-03-14", final: true });
    expect(whatIsDue(now, [snapshot("2027-03-14", { isFinal: true })])).toBeNull();
  });

  // The refresh refuses a day before the live snapshot's, so Selection Sunday's final can't be made any more.
  it("is the final of the live snapshot's day when that is after Selection Sunday", () => {
    const now = at("2027-03-18 11:17");
    const heldFinal = snapshot("2027-03-14", { status: "draft", publishedAt: null });
    expect(whatIsDue(now, [heldFinal, snapshot("2027-03-16"), snapshot("2027-03-07")])).toEqual({
      season: 2027,
      day: "2027-03-16",
      final: true,
    });
  });

  it("is still Selection Sunday's final with only a draft of a later day", () => {
    const draft = snapshot("2027-03-16", { status: "draft", publishedAt: null });
    expect(whatIsDue(at("2027-03-18 11:17"), [draft, snapshot("2027-03-07")])).toEqual({
      season: 2027,
      day: "2027-03-14",
      final: true,
    });
  });
});

describe("isFirstMorning", () => {
  it.each([
    ["2027-01-04 11:17", true],
    ["2027-01-05 10:00", false],
    ["2027-01-05 11:17", false],
  ])("of January 3 at %s is %s", (now, expected) => {
    expect(isFirstMorning({ season: 2027, day: "2027-01-03", final: false }, at(now))).toBe(expected);
  });
});
