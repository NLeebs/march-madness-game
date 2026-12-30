import { afterEach, describe, expect, it } from "vitest";
import { defaultYearId, yearLabel } from "@/src/functions/years";

const y = (year: number, isComplete: boolean, statsAsOf = `${year}-03-15`) => ({
  id: `y${year}`,
  year,
  isComplete,
  statsAsOf,
});

describe("defaultYearId", () => {
  it("is the newest complete year", () => {
    expect(defaultYearId([y(2025, true), y(2026, true), y(2027, false)])).toBe("y2026");
    expect(defaultYearId([y(2025, true), y(2026, true), y(2027, true)])).toBe("y2027");
  });

  it("is the newest year when none is complete", () => {
    expect(defaultYearId([y(2027, false), y(2028, false)])).toBe("y2028");
  });

  it("is empty without years", () => {
    expect(defaultYearId([])).toBe("");
    expect(defaultYearId(undefined)).toBe("");
  });
});

describe("yearLabel", () => {
  const timeZone = process.env.TZ;
  afterEach(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });

  it("is the bare year when it is complete", () => {
    expect(yearLabel(y(2026, true))).toBe("2026");
  });

  it.each(["America/Los_Angeles", "Pacific/Auckland"])("dates an unfinished year the same in %s", (zone) => {
    process.env.TZ = zone;
    expect(yearLabel(y(2027, false, "2027-01-03"))).toBe("2027 (stats as of Jan 3)");
    expect(yearLabel(y(2027, false, "2026-12-31"))).toBe("2027 (stats as of Dec 31)");
  });
});
