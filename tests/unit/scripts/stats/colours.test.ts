import { describe, it, expect } from "vitest";
import { expandConferenceMapColours, expandHexColour } from "@/scripts/stats/lib/colours";
import { firebaseYear } from "./fixtures";

describe("expandHexColour", () => {
  it.each([
    ["#fFf", "#ffFFff"],
    ["#000", "#000000"],
    ["#A1b2C3", "#A1b2C3"],
    ["#001A57", "#001A57"],
  ])("%s -> %s", (input, output) => {
    expect(expandHexColour(input)).toBe(output);
  });

  it("keeps null", () => {
    expect(expandHexColour(null)).toBeNull();
  });
});

describe("expandConferenceMapColours", () => {
  it("expands both colours of every team without touching the input", () => {
    const input = firebaseYear();
    const before = structuredClone(input);
    const result = expandConferenceMapColours(input);
    expect(input).toEqual(before);
    expect(result.acc.Duke["secondary-color"]).toBe("#ffffff");
    expect(result.acc.Duke["primary-color"]).toBe("#001A57");
    expect(result.bigTen.Purdue["secondary-color"]).toBeNull();
    expect(result.acc.Duke["stats-offensive"]).toEqual(input.acc.Duke["stats-offensive"]);
  });
});
