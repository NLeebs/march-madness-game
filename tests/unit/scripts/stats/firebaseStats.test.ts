import { describe, it, expect } from "vitest";
import { parseFirebaseYear } from "@/scripts/stats/lib/firebaseStats";
import { firebaseTeam, firebaseYear } from "./fixtures";

function withDuke(change: Record<string, unknown>): unknown {
  return { acc: { Duke: { ...firebaseTeam("Duke"), ...change } } };
}

describe("parseFirebaseYear", () => {
  it("parses a valid year document", () => {
    expect(parseFirebaseYear(firebaseYear(), 2026)).toEqual(firebaseYear());
  });

  it.each([
    ["rpi", { rpi: "17.5" }],
    ["possessions", { possessions: "69" }],
    ["possessions", { possessions: 69.1 }],
    ["primary-color", { "primary-color": "red" }],
    ["primary-color", { "primary-color": null }],
    ["secondary-color", { "secondary-color": "#ff" }],
    ["schedule-strength", { "schedule-strength": "07a" }],
    ["coach", { coach: "K" }],
  ])("rejects a bad %s and names the team and field", (field, change) => {
    expect(() => parseFirebaseYear(withDuke(change), 2026)).toThrow(
      new RegExp(`2026.*acc.*Duke.*${field}`),
    );
  });

  it("rejects a bad percentage inside stats-offensive", () => {
    const doc = withDuke({
      "stats-offensive": { ...firebaseTeam("Duke")["stats-offensive"], "three-point-percentage": "0.3" },
    });
    expect(() => parseFirebaseYear(doc, 2026)).toThrow(/Duke.*stats-offensive.*three-point-percentage/);
  });

  it("rejects a team whose name differs from its key", () => {
    const doc = { acc: { Duke: firebaseTeam("Duke University") } };
    expect(() => parseFirebaseYear(doc, 2026)).toThrow(/2026.*acc.*Duke.*name/);
  });

  it("accepts 3- and 6-digit colours in any case and a null secondary colour", () => {
    const doc = withDuke({ "primary-color": "#fFf", "secondary-color": null });
    expect(parseFirebaseYear(doc, 2026).acc.Duke["primary-color"]).toBe("#fFf");
  });
});
