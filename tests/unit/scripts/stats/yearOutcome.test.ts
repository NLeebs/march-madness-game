import { describe, it, expect } from "vitest";
import { exitCode, planWrites, planYear, shouldPublish } from "@/scripts/stats/lib/yearOutcome";

const equal = { equal: true, total: 0, differences: [] };
const unequal = { equal: false, total: 1, differences: ["acc / Duke / mascot: \"a\" vs \"b\""] };

describe("planYear", () => {
  it("only checks parity for a year that is already final", () => {
    expect(planYear(true)).toBe("parity-only");
  });
  it("ingests and publishes a year with no final snapshot", () => {
    expect(planYear(false)).toBe("ingest-and-publish");
  });
});

describe("shouldPublish", () => {
  it("publishes an equal draft when writing", () => {
    expect(shouldPublish(equal, true)).toBe(true);
  });
  it("never publishes a draft that differs from Firebase", () => {
    expect(shouldPublish(unequal, true)).toBe(false);
  });
  it("never publishes in a dry run", () => {
    expect(shouldPublish(equal, false)).toBe(false);
  });
});

describe("exitCode", () => {
  it("is 0 when every year is ok", () => {
    expect(exitCode([{ year: 2023, ok: true }, { year: 2024, ok: true }])).toBe(0);
  });
  it("is 1 when any year failed", () => {
    expect(exitCode([{ year: 2023, ok: true }, { year: 2024, ok: false }])).toBe(1);
  });
  it("is 1 when no year ran", () => {
    expect(exitCode([])).toBe(1);
  });
});

describe("planWrites", () => {
  it("writes nothing for a final year, even when teams differ from Firebase", () => {
    expect(planWrites({ hasFinalSnapshot: true, write: true, unlinked: 3, changedTeams: 5 })).toEqual({
      linkPrograms: false,
      updateTeams: false,
      ingest: false,
    });
  });
  it("links, updates and ingests a year with no final snapshot when writing", () => {
    expect(planWrites({ hasFinalSnapshot: false, write: true, unlinked: 3, changedTeams: 5 })).toEqual({
      linkPrograms: true,
      updateTeams: true,
      ingest: true,
    });
  });
  it("skips the link and the update when there is nothing to change", () => {
    expect(planWrites({ hasFinalSnapshot: false, write: true, unlinked: 0, changedTeams: 0 })).toEqual({
      linkPrograms: false,
      updateTeams: false,
      ingest: true,
    });
  });
  it("writes nothing in a dry run", () => {
    expect(planWrites({ hasFinalSnapshot: false, write: false, unlinked: 3, changedTeams: 5 })).toEqual({
      linkPrograms: false,
      updateTeams: false,
      ingest: false,
    });
  });
});
