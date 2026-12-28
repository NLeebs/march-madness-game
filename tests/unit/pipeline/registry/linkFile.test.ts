import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { RegistryError } from "@/pipeline/registry/link";
import { loadLinkFile, parseLinkFile } from "@/pipeline/registry/linkFile";
import { buildRegistryConferences, buildRegistryPrograms } from "@/tests/factories";
import cbbdConferences from "@/tests/fixtures/cbbd/conferences.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, readFileSync: vi.fn(fs.readFileSync) };
});

describe("the committed link file", () => {
  const linkFile = loadLinkFile();

  it("maps each of our 32 conference keys to its own CBBD conference", () => {
    const ids = Object.values(linkFile.conferences);
    const cbbdIds = cbbdConferences.map((conference) => conference.id);

    expect(Object.keys(linkFile.conferences).sort()).toEqual(
      buildRegistryConferences()
        .map((conference) => conference.key)
        .sort(),
    );
    expect(ids).toHaveLength(32);
    expect(new Set(ids).size).toBe(32);
    expect(ids.filter((id) => !cbbdIds.includes(id))).toEqual([]);
  });

  // The pairs of the spec's "The link file" section, which the owner checked.
  it.each([
    ["albany", "UAlbany"],
    ["american", "American University"],
    ["appalachian-state", "App State"],
    ["illinois-chicago", "UIC"],
    ["iupui", "IU Indianapolis"],
    ["liu", "Long Island University"],
    ["louisiana-lafayette", "Louisiana"],
    ["louisiana-monroe", "UL Monroe"],
    ["loyola-md", "Loyola Maryland"],
    ["maryland-eastern-shore", "Maryland Eastern Shore"],
    ["massachusetts-lowell-river", "UMass Lowell"],
    ["mcneese-state", "McNeese"],
    ["middle-tennessee-state", "Middle Tennessee"],
    ["mount-saint-mary-s", "Mount St. Mary's"],
    ["nicholls-state", "Nicholls"],
    ["north-carolina-state", "NC State"],
    ["penn", "Pennsylvania"],
    ["queens", "Queens University"],
    ["saint-bonaventure", "St. Bonaventure"],
    ["sam-houston-state", "Sam Houston"],
    ["san-jose-state", "San José State"],
    ["seattle", "Seattle U"],
    ["siu-edwardsville", "SIU Edwardsville"],
    ["southeastern-louisiana", "SE Louisiana"],
    ["st-thomas", "St. Thomas-Minnesota"],
    ["tennessee-martin", "UT Martin"],
    ["texas-a-m-cc", "Texas A&M-Corpus Christi"],
    ["texas-arlington", "UT Arlington"],
    ["texas-christian", "TCU"],
    ["texas-rio-grande", "UT Rio Grande Valley"],
    ["umass", "Massachusetts"],
    ["usc-upstate", "South Carolina Upstate"],
  ])("links %s to %s", (slug, school) => {
    expect(linkFile.programs[slug]).toBe(school);
  });

  it("maps 32 of our program slugs to a CBBD school of 2026", () => {
    const slugs = buildRegistryPrograms().map((program) => program.slug);
    const schools = teams2026.map((team) => team.school);

    expect(Object.keys(linkFile.programs)).toHaveLength(32);
    expect(Object.keys(linkFile.programs).filter((slug) => !slugs.includes(slug))).toEqual([]);
    expect(Object.values(linkFile.programs).filter((school) => !schools.includes(school))).toEqual([]);
  });
});

describe("parseLinkFile", () => {
  const valid = { conferences: { acc: 2 }, programs: { umass: "Massachusetts" } };

  it("returns a valid file", () => {
    expect(parseLinkFile(valid)).toEqual(valid);
  });

  it.each([
    ["a zero conference id", { ...valid, conferences: { acc: 0 } }, /"acc"/],
    ["a fractional conference id", { ...valid, conferences: { acc: 2.5 } }, /"acc"/],
    ["a conference id as text", { ...valid, conferences: { acc: "2" } }, /"acc"/],
    ["an empty school", { ...valid, programs: { umass: "" } }, /"umass"/],
    ["an unknown section", { ...valid, teams: {} }, /"?teams"?/],
    ["a missing section", { conferences: valid.conferences }, /"programs"/],
  ])("rejects %s and names it", (_case, json, message) => {
    expect(() => parseLinkFile(json)).toThrow(message);
  });
});

describe("loadLinkFile", () => {
  it("reads the path it is given", () => {
    expect(() => loadLinkFile("pipeline/config/missing.json")).toThrow(/missing\.json/);
  });

  it.each([
    ["is not JSON", '{"conferences": ', /JSON/],
    ["has a bad value", '{"conferences": {"acc": "2"}, "programs": {}}', /conferences\.acc/],
    ["lacks a section", '{"conferences": {"acc": 2}}', /programs/],
  ])("names a file that %s", (_case, text, detail) => {
    vi.mocked(readFileSync).mockReturnValueOnce(text);

    let error: unknown;
    try {
      loadLinkFile("some/links.json");
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(RegistryError);
    expect((error as RegistryError).message).toMatch(/^some\/links\.json is not a valid link file: /);
    expect((error as RegistryError).message).toMatch(detail);
  });
});
