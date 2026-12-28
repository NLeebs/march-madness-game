import { describe, expect, it } from "vitest";
import { loadLinkFile, parseLinkFile } from "@/pipeline/registry/linkFile";
import { buildRegistryConferences, buildRegistryPrograms } from "@/tests/factories";
import cbbdConferences from "@/tests/fixtures/cbbd/conferences.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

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
});
