import { describe, expect, it } from "vitest";
import { currentSeason, endOfDay, isFinished, lastFinishedDay, usDay } from "@/pipeline/cli/seasonDay";

describe("endOfDay", () => {
  it.each([
    ["2026-03-08", "2026-03-09T10:00:00.000Z"],
    ["2026-12-31", "2027-01-01T10:00:00.000Z"],
    ["2028-02-28", "2028-02-29T10:00:00.000Z"],
  ])("%s ends at %s", (day, end) => {
    expect(endOfDay(day)).toBe(end);
  });

  it.each(["2026-02-30", "2026-13-01", "2026-3-8", "20260308", "2026-03-08T00:00:00Z", ""])("refuses %j", (day) => {
    expect(() => endOfDay(day)).toThrow(/is not a day/);
  });
});

describe("lastFinishedDay", () => {
  it.each([
    ["2027-01-04T09:59:59.999Z", "2027-01-02"],
    ["2027-01-04T10:00:00.000Z", "2027-01-03"],
    ["2027-01-01T12:00:00.000Z", "2026-12-31"],
    ["2028-03-01T10:00:00.000Z", "2028-02-29"],
  ])("at %s is %s", (now, day) => {
    expect(lastFinishedDay(new Date(now))).toBe(day);
  });
});

describe("currentSeason", () => {
  it.each([
    ["2026-12-31T11:17:00.000Z", 2026],
    ["2027-01-01T09:59:59.000Z", 2026],
    ["2027-01-01T10:00:00.000Z", 2027],
    ["2027-07-01T00:00:00.000Z", 2027],
  ])("at %s is %i", (now, season) => {
    expect(currentSeason(new Date(now))).toBe(season);
  });
});

describe("isFinished", () => {
  it("turns true at 10:00 UTC the next day", () => {
    expect(isFinished("2027-01-03", new Date("2027-01-04T09:59:59.999Z"))).toBe(false);
    expect(isFinished("2027-01-03", new Date("2027-01-04T10:00:00.000Z"))).toBe(true);
  });
});

describe("usDay", () => {
  it("counts a start up to 10:00 UTC to the day before", () => {
    expect(usDay("2027-01-03T10:00:00.000Z")).toBe("2027-01-02");
    expect(usDay("2027-01-03T10:00:00.001Z")).toBe("2027-01-03");
  });
});
