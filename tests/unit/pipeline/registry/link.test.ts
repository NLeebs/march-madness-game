import { describe, expect, it } from "vitest";
import { linkConferences, linkPrograms, RegistryError } from "@/pipeline/registry/link";
import { loadLinkFile } from "@/pipeline/registry/linkFile";
import type { LinkFile, RegistryConference, RegistryProgram } from "@/pipeline/registry/types";
import type { CbbdTeam } from "@/pipeline/sources/cbbd";
import { buildRegistryConferences, buildRegistryPrograms } from "@/tests/factories";
import cbbdConferences from "@/tests/fixtures/cbbd/conferences.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";
import teams2027 from "@/tests/fixtures/cbbd/teams-2027.json";

const linkFile = loadLinkFile();
const queens = teams2026.find((team) => team.school === "Queens University")!;

function withConference(key: string, id: number): LinkFile {
  return { ...linkFile, conferences: { ...linkFile.conferences, [key]: id } };
}

function withProgram(slug: string, school: string): LinkFile {
  return { ...linkFile, programs: { ...linkFile.programs, [slug]: school } };
}

function withoutConference(key: string): LinkFile {
  const conferences = { ...linkFile.conferences };
  delete conferences[key];
  return { ...linkFile, conferences };
}

function setConferenceId(key: string, id: number): RegistryConference[] {
  return buildRegistryConferences().map((row) => (row.key === key ? { ...row, cbbd_conference_id: id } : row));
}

function setTeamId(slug: string, id: number): RegistryProgram[] {
  return buildRegistryPrograms().map((row) => (row.slug === slug ? { ...row, cbbd_team_id: id } : row));
}

/** Runs `link` and returns the message of the RegistryError it must throw. */
function registryErrorOf(link: () => unknown): string {
  try {
    link();
  } catch (error) {
    expect(error).toBeInstanceOf(RegistryError);
    return (error as RegistryError).message;
  }
  throw new Error("expected a RegistryError");
}

describe("linkConferences", () => {
  it("links all 32 conferences, pac12 included, from the 2026 data", () => {
    const result = linkConferences(linkFile, buildRegistryConferences(), cbbdConferences, teams2026);

    expect(result.links).toHaveLength(32);
    expect(result.links).toContainEqual({ conference_id: "conference-pac12", cbbd_conference_id: 33 });
    expect(result.links).toContainEqual({ conference_id: "conference-maac", cbbd_conference_id: 16 });
    expect(result.byCbbdId.size).toBe(32);
    expect(result.byCbbdId.get(16)?.key).toBe("maac");
  });

  it("gives no new links once they are stored", () => {
    const { links } = linkConferences(linkFile, buildRegistryConferences(), cbbdConferences, teams2026);
    const idOf = new Map(links.map((link) => [link.conference_id, link.cbbd_conference_id]));
    const stored = buildRegistryConferences().map((row) => ({
      ...row,
      cbbd_conference_id: idOf.get(row.id) ?? null,
    }));

    const again = linkConferences(linkFile, stored, cbbdConferences, teams2026);

    expect(again.links).toEqual([]);
    expect(again.byCbbdId.size).toBe(32);
  });

  it("keeps a stored link that the link file leaves out", () => {
    const result = linkConferences(withoutConference("acc"), setConferenceId("acc", 2), cbbdConferences, teams2026);

    expect(result.links).toHaveLength(31);
    expect(result.byCbbdId.get(2)?.key).toBe("acc");
  });

  it("reports the conferences CBBD names differently", () => {
    const { renamed } = linkConferences(linkFile, buildRegistryConferences(), cbbdConferences, teams2026);

    expect(renamed).toContainEqual({ key: "wac", ours: "WAC", cbbd: "UAC" });
    expect(renamed.map((entry) => entry.key)).not.toContain("acc");
  });

  it("rejects a link-file key that is not one of ours", () => {
    const message = registryErrorOf(() =>
      linkConferences(withConference("bigTenn", 10), buildRegistryConferences(), cbbdConferences, teams2026),
    );

    expect(message).toContain('"bigTenn"');
  });

  it("rejects a link-file id that CBBD doesn't have", () => {
    const message = registryErrorOf(() =>
      linkConferences(withConference("acc", 999), buildRegistryConferences(), cbbdConferences, teams2026),
    );

    expect(message).toContain('"acc"');
    expect(message).toContain("999");
  });

  it("rejects a season team in a conference we have no link for", () => {
    const message = registryErrorOf(() =>
      linkConferences(withoutConference("wac"), buildRegistryConferences(), cbbdConferences, teams2026),
    );

    expect(message).toContain("unknown CBBD conference UAC: add it to the link file");
  });

  it("rejects a season team without a conference and names the team", () => {
    const teams = [{ ...teams2026[0], conferenceId: null, conference: null }];
    const message = registryErrorOf(() =>
      linkConferences(linkFile, buildRegistryConferences(), cbbdConferences, teams),
    );

    expect(message).toContain("Siena");
  });

  it("rejects a stored id that differs from the link file", () => {
    const message = registryErrorOf(() =>
      linkConferences(linkFile, setConferenceId("acc", 34), cbbdConferences, teams2026),
    );

    expect(message).toContain('"acc"');
    expect(message).toContain("34");
  });

  it("rejects two conferences with the same CBBD id", () => {
    const message = registryErrorOf(() =>
      linkConferences(withConference("wac", 2), buildRegistryConferences(), cbbdConferences, teams2026),
    );

    expect(message).toContain('"acc"');
    expect(message).toContain('"wac"');
  });
});

describe("linkPrograms", () => {
  it("links all 363 programs of 2026", () => {
    const result = linkPrograms(linkFile, buildRegistryPrograms(), teams2026);

    expect(result.links).toHaveLength(363);
    expect(result.byCbbdId.size).toBe(363);
    expect(result.unlinked).toEqual([]);
    // Siena by its own name, UMass through the link file.
    expect(result.byCbbdId.get(264)?.slug).toBe("siena");
    const massachusetts = teams2026.find((team) => team.school === "Massachusetts");
    expect(result.links).toContainEqual({ program_id: "program-umass", cbbd_team_id: massachusetts?.id });
  });

  it("gives no new links once they are stored", () => {
    const { links } = linkPrograms(linkFile, buildRegistryPrograms(), teams2026);
    const idOf = new Map(links.map((link) => [link.program_id, link.cbbd_team_id]));
    const stored = buildRegistryPrograms().map((row) => ({ ...row, cbbd_team_id: idOf.get(row.id) ?? null }));

    const again = linkPrograms(linkFile, stored, teams2026);

    expect(again.links).toEqual([]);
    expect(again.unlinked).toEqual([]);
    expect(again.byCbbdId.size).toBe(363);
  });

  it("never matches a linked program by name", () => {
    const renamed = teams2026.map((team) => (team.id === 264 ? { ...team, school: "Siena College" } : team));

    const result = linkPrograms(linkFile, setTeamId("siena", 264), renamed);

    expect(result.links).toHaveLength(362);
    expect(result.unlinked).toEqual([]);
    expect(result.byCbbdId.get(264)?.slug).toBe("siena");
  });

  it.each<[string, CbbdTeam[]]>([
    ["CBBD renamed", teams2026.map((team) => (team.id === queens.id ? { ...team, school: "Queens" } : team))],
    ["left Division I", teams2026.filter((team) => team.id !== queens.id)],
  ])("accepts a linked program whose link-file school %s", (_case, season) => {
    const result = linkPrograms(linkFile, setTeamId("queens", queens.id), season);

    expect(result.links).toHaveLength(362);
    expect(result.unlinked).toEqual([]);
    expect(result.byCbbdId.get(queens.id)?.slug).toBe("queens");
  });

  it("returns a program with no school in the season as unlinked", () => {
    const result = linkPrograms(linkFile, buildRegistryPrograms(), teams2027);

    expect(result.unlinked.map((program) => program.name)).toEqual(["St. Francis (PA)"]);
    expect(result.links).toHaveLength(362);
  });

  it("rejects a link-file slug that is not a program", () => {
    const message = registryErrorOf(() =>
      linkPrograms(withProgram("u-mass", "Massachusetts"), buildRegistryPrograms(), teams2026),
    );

    expect(message).toContain('"u-mass"');
  });

  it("rejects a link-file school that CBBD doesn't have in the season", () => {
    const message = registryErrorOf(() =>
      linkPrograms(withProgram("umass", "Masachusetts"), buildRegistryPrograms(), teams2026),
    );

    expect(message).toContain('"umass"');
    expect(message).toContain('"Masachusetts"');
  });

  it("rejects a linked program whose link-file school is another CBBD team", () => {
    const massachusetts = teams2026.find((team) => team.school === "Massachusetts")!;

    const message = registryErrorOf(() => linkPrograms(linkFile, setTeamId("umass", 999999), teams2026));

    expect(message).toContain('"umass"');
    expect(message).toContain('"Massachusetts"');
    expect(message).toContain(String(massachusetts.id));
    expect(message).toContain("999999");
  });

  it("rejects two programs that match the same school", () => {
    const message = registryErrorOf(() =>
      linkPrograms(withProgram("umass", "Siena"), buildRegistryPrograms(), teams2026),
    );

    expect(message).toContain('"umass"');
    expect(message).toContain('"siena"');
  });

  it("rejects a match to a school another program is already linked to", () => {
    // Siena's CBBD id is stored on Yale, which sorts after Siena.
    const message = registryErrorOf(() => linkPrograms(linkFile, setTeamId("yale", 264), teams2026));

    expect(message).toContain('"siena"');
    expect(message).toContain('"yale"');
  });
});
