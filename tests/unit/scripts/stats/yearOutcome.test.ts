import { describe, it, expect } from "vitest";
import { exitCode, planYear, shouldPublish } from "@/scripts/stats/lib/yearOutcome";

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
