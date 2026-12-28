import { describe, it, expect } from "vitest";
import { expandHexColour, isNearWhite, pickTeamColours, toCbbdHex } from "@/pipeline/registry/colours";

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

describe("toCbbdHex", () => {
  it.each([
    ["9D1244", "#9d1244"],
    ["002244", "#002244"],
    ["fff", "#ffffff"],
    ["A1c", "#aa11cc"],
  ])("%s -> %s", (input, output) => {
    expect(toCbbdHex(input)).toBe(output);
  });

  it.each([null, "", "zzz", "ffff", "12345", "1234567", "#9D1244", "9D1244 "])("%j -> null", (input) => {
    expect(toCbbdHex(input)).toBeNull();
  });
});

describe("isNearWhite", () => {
  it.each(["#ffffff", "#f8f8f8", "#e7e7e7"])("%s is near-white", (hex) => {
    expect(isNearWhite(hex)).toBe(true);
  });

  // 0xe6 = 230 is the limit; one channel at or below it is enough.
  it.each(["#e6e6e6", "#e6ffff", "#ffe6ff", "#ffffe6", "#000000"])("%s is not near-white", (hex) => {
    expect(isNearWhite(hex)).toBe(false);
  });
});

describe("pickTeamColours", () => {
  it("swaps a near-white primary with a darker secondary", () => {
    expect(pickTeamColours("ffffff", "000000")).toEqual({ primary: "#000000", secondary: "#ffffff", swapped: true });
  });

  it("normalizes both colours without swapping a dark primary", () => {
    expect(pickTeamColours("9D1244", "FFF")).toEqual({ primary: "#9d1244", secondary: "#ffffff", swapped: false });
  });

  it.each([null, "zzz"])("keeps a near-white primary when the secondary is %j", (secondary) => {
    expect(pickTeamColours("ffffff", secondary)).toEqual({ primary: "#ffffff", secondary: null, swapped: false });
  });

  it("does not swap two near-white colours", () => {
    expect(pickTeamColours("ffffff", "f8f8f8")).toEqual({ primary: "#ffffff", secondary: "#f8f8f8", swapped: false });
  });

  it.each([null, "zzz"])("never promotes the secondary when the primary is %j", (primary) => {
    expect(pickTeamColours(primary, "002244")).toEqual({ primary: null, secondary: "#002244", swapped: false });
  });
});
