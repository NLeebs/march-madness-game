import { describe, expect, it } from "vitest";
import type { SyncSeasonTeamsPayload } from "@/models";
import {
  linkConferences,
  linkPrograms,
  loadColourOverrides,
  loadLinkFile,
  loadLogoFile,
  placeholderLogos,
  planSeason,
  RegistryError,
} from "@/pipeline/registry";
import type { RegistryConference, RegistryProgram, RegistryTeam, SeasonInput } from "@/pipeline/registry";
import { renderSyncReport } from "@/pipeline/report";
import type { CbbdTeam } from "@/pipeline/sources/cbbd";
import { buildRegistryConferences, buildRegistryPrograms, buildRegistryTeams } from "@/tests/factories";
import cbbdConferences from "@/tests/fixtures/cbbd/conferences.json";
import ours2026 from "@/tests/fixtures/cbbd/ours-2026.json";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";
import teams2027 from "@/tests/fixtures/cbbd/teams-2027.json";

const linkFile = loadLinkFile();

/** Our conferences and programs once the 2026 links are stored. */
function linkedConferences(): RegistryConference[] {
  const { links } = linkConferences(linkFile, buildRegistryConferences(), cbbdConferences, teams2026);
  const idOf = new Map(links.map((link) => [link.conference_id, link.cbbd_conference_id]));
  return buildRegistryConferences().map((row) => ({ ...row, cbbd_conference_id: idOf.get(row.id) ?? null }));
}

function linkedPrograms(): RegistryProgram[] {
  const { links } = linkPrograms(linkFile, buildRegistryPrograms(), teams2026);
  const idOf = new Map(links.map((link) => [link.program_id, link.cbbd_team_id]));
  return buildRegistryPrograms().map((row) => ({ ...row, cbbd_team_id: idOf.get(row.id) ?? null }));
}

function frozen2026(overrides: Partial<SeasonInput> = {}): SeasonInput {
  return {
    season: 2026,
    yearExists: true,
    frozen: true,
    programs: buildRegistryPrograms(),
    conferences: buildRegistryConferences(),
    teams: buildRegistryTeams(),
    latestLogos: new Map(),
    previousConferences: new Map(),
    cbbdTeams: teams2026,
    cbbdConferences,
    linkFile,
    colourOverrides: {},
    logoFile: {},
    placeholderLogos: new Set(),
    ...overrides,
  };
}

/** 2027 before any of its rows exist. */
function open2027(overrides: Partial<SeasonInput> = {}): SeasonInput {
  return {
    season: 2027,
    yearExists: true,
    frozen: false,
    programs: linkedPrograms(),
    conferences: linkedConferences(),
    teams: [],
    latestLogos: new Map(ours2026.map((team) => [`program-${team.slug}`, team.team_logo])),
    previousConferences: new Map(ours2026.map((team) => [`program-${team.slug}`, team.conference])),
    cbbdTeams: teams2027,
    cbbdConferences,
    linkFile,
    colourOverrides: {},
    logoFile: {},
    placeholderLogos: new Set(),
    ...overrides,
  };
}

/** The 2027 input after `payload` was written, as sync_season_teams applies it to an empty season. */
function afterWriting(payload: SyncSeasonTeamsPayload): SeasonInput {
  const nameOf = new Map(payload.program_names.map((entry) => [entry.program_id, entry.name]));
  const programs = [
    ...linkedPrograms().map((program) => ({ ...program, name: nameOf.get(program.id) ?? program.name })),
    ...payload.new_programs.map(({ name, cbbd_team_id }) => {
      const slug = name.toLowerCase().replaceAll(" ", "-");
      return { id: `program-${slug}`, slug, name, cbbd_team_id };
    }),
  ];
  const teams = payload.teams.map(({ program_id, cbbd_team_id, ...details }) => {
    const id = program_id ?? programs.find((program) => program.cbbd_team_id === cbbd_team_id)!.id;
    return { ...details, id: `team-${id}`, program_id: id };
  });
  return open2027({ programs, teams });
}

/** 2027 with every row stored and equal to CBBD. */
function synced2027(): SeasonInput {
  return afterWriting(planSeason(open2027()).payload);
}

function changeRow(input: SeasonInput, name: string, change: Partial<RegistryTeam>): SeasonInput {
  expect(input.teams.some((team) => team.name === name)).toBe(true);
  return { ...input, teams: input.teams.map((team) => (team.name === name ? { ...team, ...change } : team)) };
}

function changeCbbd(input: SeasonInput, school: string, change: Partial<CbbdTeam>): SeasonInput {
  expect(input.cbbdTeams.some((team) => team.school === school)).toBe(true);
  return {
    ...input,
    cbbdTeams: input.cbbdTeams.map((team) => (team.school === school ? { ...team, ...change } : team)),
  };
}

function issuesOf(input: SeasonInput, school: string): string[] {
  return planSeason(input)
    .changes.needsAttention.filter((entry) => entry.school === school)
    .map((entry) => entry.issue);
}

function registryErrorOf(input: SeasonInput): string {
  try {
    planSeason(input);
  } catch (error) {
    expect(error).toBeInstanceOf(RegistryError);
    return (error as RegistryError).message;
  }
  throw new Error("expected a RegistryError");
}

describe("planSeason, frozen season", () => {
  it("writes only the links", () => {
    const { payload, changes } = planSeason(frozen2026());

    expect(payload.year).toBe(2026);
    expect(payload.program_links).toHaveLength(363);
    expect(payload.conference_links).toHaveLength(32);
    expect(payload).toMatchObject({ new_programs: [], program_names: [], teams: [] });
    expect(changes).toMatchObject({ programLinks: 363, conferenceLinks: 32 });
  });

  it("reports how CBBD differs, and nothing as a change", () => {
    const { changes } = planSeason(frozen2026());

    expect(changes.differsFromCbbd).toHaveLength(637);
    expect(changes.differsFromCbbd).toContainEqual({
      name: "Iowa",
      field: "primary_color",
      ours: "#ffcd00",
      cbbd: "#000000",
    });
    expect(changes.differsFromCbbd).toContainEqual({
      name: "Albany",
      field: "name",
      ours: "Albany",
      cbbd: "UAlbany",
    });
    expect(changes.cbbdOnly).toEqual(["Le Moyne", "New Haven"]);
    expect(changes.conferenceNames).toContainEqual({ key: "wac", ours: "WAC", cbbd: "UAC" });
    expect(changes).toMatchObject({
      newPrograms: [],
      added: [],
      dropped: [],
      moved: [],
      renamed: [],
      detailChanges: [],
      needsAttention: [],
    });
  });

  it("compares colours without regard to letter case or 3-digit hex", () => {
    const input = changeCbbd(
      changeRow(frozen2026(), "Iowa", { primary_color: "#ABC", secondary_color: "#FCD116" }),
      "Iowa",
      { primaryColor: "aabbcc", secondaryColor: "fcd116" },
    );

    expect(planSeason(input).changes.differsFromCbbd.filter((entry) => entry.name === "Iowa")).toEqual([]);
  });

  it("reports a different mascot and conference, but not a value CBBD lacks", () => {
    const input = changeCbbd(frozen2026(), "Iowa", {
      mascot: "Hawks",
      primaryColor: null,
      secondaryColor: null,
      conferenceId: 33,
    });

    expect(planSeason(input).changes.differsFromCbbd.filter((entry) => entry.name === "Iowa")).toEqual([
      { name: "Iowa", field: "mascot", ours: "Hawkeyes", cbbd: "Hawks" },
      { name: "Iowa", field: "conference", ours: "bigTen", cbbd: "Pac-12" },
    ]);
  });

  it("doesn't report a swapped pair when CBBD lacks one of its colours", () => {
    const input = changeCbbd(
      changeRow(frozen2026(), "Iowa", { primary_color: "#000", secondary_color: "#FFF" }),
      "Iowa",
      { primaryColor: "ffffff", secondaryColor: null },
    );

    expect(planSeason(input).changes.differsFromCbbd.filter((entry) => entry.name === "Iowa")).toEqual([]);
  });

  it.each([
    [
      "a near-white primary next to a stored dark pair",
      ["#123456", "#aa0000"],
      ["ffffff", null],
      [{ field: "primary_color", ours: "#123456", cbbd: "#ffffff" }],
    ],
    ["a near-white primary we store unswapped", ["#ffffff", "#123456"], ["ffffff", null], []],
    [
      "another near-white next to a pair stored swapped",
      ["#000000", "#ffffff"],
      ["f5f5f5", null],
      [{ field: "secondary_color", ours: "#ffffff", cbbd: "#f5f5f5" }],
    ],
    [
      "only a secondary",
      ["#123456", "#aa0000"],
      [null, "00ff00"],
      [{ field: "secondary_color", ours: "#aa0000", cbbd: "#00ff00" }],
    ],
  ])("never gives our own colour as CBBD's: %s", (_case, stored, cbbd, expected) => {
    const input = changeCbbd(
      changeRow(frozen2026(), "Iowa", { primary_color: stored[0], secondary_color: stored[1] }),
      "Iowa",
      { primaryColor: cbbd[0], secondaryColor: cbbd[1] },
    );

    expect(planSeason(input).changes.differsFromCbbd.filter((entry) => entry.name === "Iowa")).toEqual(
      expected.map((difference) => ({ name: "Iowa", ...difference })),
    );
  });

  it("reports a linked team that CBBD doesn't list", () => {
    const input = frozen2026({
      programs: linkedPrograms(),
      cbbdTeams: teams2026.filter((team) => team.school !== "Iowa"),
    });

    expect(planSeason(input).changes.differsFromCbbd).toContainEqual({
      name: "Iowa",
      field: "name",
      ours: "Iowa",
      cbbd: null,
    });
  });

  it("reports what its rows lack or still have the placeholder for, and nothing about their colours", () => {
    const rows = changeRow(
      changeRow(changeRow(frozen2026(), "Iowa", { team_logo: null }), "Duke", { team_logo: "/team-logos/new.png" }),
      "Yale",
      { primary_color: "#ffffff" },
    );

    expect(planSeason({ ...rows, placeholderLogos: new Set(["/team-logos/new.png"]) }).changes.needsAttention).toEqual([
      { school: "Duke", issue: "placeholder logo" },
      { school: "Iowa", issue: "no logo" },
    ]);
  });

  it("rejects a team whose program has no match", () => {
    const programs = buildRegistryPrograms().map((program) =>
      program.slug === "iowa" ? { ...program, name: "Iowa Hawks" } : program,
    );

    const message = registryErrorOf(frozen2026({ programs }));

    expect(message).toContain("Iowa Hawks");
    expect(message).toContain("add them to pipeline/config/cbbd-links.json");
  });

  it("lists no team of last season as missing from CBBD", () => {
    const stFrancis = buildRegistryPrograms().filter((program) => program.name === "St. Francis (PA)");
    const previousConferences = new Map(stFrancis.map((program) => [program.id, "nec"]));
    const input = frozen2026({
      previousConferences,
      teams: buildRegistryTeams().filter((team) => team.name !== "St. Francis (PA)"),
      cbbdTeams: teams2027,
    });

    expect(previousConferences.size).toBe(1);
    expect(planSeason(input).changes.notInCbbd).toEqual([]);
  });

  it("allows an unmatched program that has no team this season", () => {
    const old = { id: "program-old", slug: "old", name: "Old School", cbbd_team_id: null };

    const { payload } = planSeason(frozen2026({ programs: [...buildRegistryPrograms(), old] }));

    expect(payload.program_links).toHaveLength(363);
  });
});

describe("planSeason, open season without rows", () => {
  it("plans every CBBD team, by program or by CBBD id", () => {
    const { payload, changes } = planSeason(open2027());

    expect(payload.teams).toHaveLength(365);
    expect(changes.added).toHaveLength(365);
    expect(changes.dropped).toEqual([]);
    expect(changes.detailChanges).toEqual([]);
    expect(changes).toMatchObject({ programLinks: 0, conferenceLinks: 0, differsFromCbbd: [], cbbdOnly: [] });
    // toStrictEqual: the database rejects an entry with both ids, and one without a detail key.
    expect(payload.teams.find((team) => team.name === "Iowa")).toStrictEqual({
      program_id: "program-iowa",
      name: "Iowa",
      mascot: "Hawkeyes",
      primary_color: "#000000",
      secondary_color: "#fcd116",
      conference_id: "conference-bigTen",
      team_logo: "/team-logos/bigTen/IowaLogo.png",
    });
    expect(payload.teams.find((team) => team.name === "Le Moyne")).toStrictEqual({
      cbbd_team_id: 140,
      name: "Le Moyne",
      mascot: "Dolphins",
      primary_color: null,
      secondary_color: null,
      conference_id: "conference-nec",
      team_logo: null,
    });
  });

  it("lists the programs of last season that CBBD doesn't list, by our name", () => {
    const { payload, changes } = planSeason(open2027());

    expect(changes.notInCbbd).toEqual([{ name: "St. Francis (PA)" }]);
    expect(JSON.stringify(payload)).not.toContain("st-francis-pa");
  });

  it("sorts the programs CBBD doesn't list, and leaves out those with no team last season", () => {
    const input = open2027();
    const old = { id: "program-old", slug: "old", name: "Old School", cbbd_team_id: null };
    const cbbdTeams = teams2027.filter((team) => team.school !== "Iowa" && team.school !== "Yale");

    const { changes } = planSeason({ ...input, programs: [old, ...input.programs].reverse(), cbbdTeams });

    expect(changes.notInCbbd).toEqual([{ name: "Iowa" }, { name: "St. Francis (PA)" }, { name: "Yale" }]);
  });

  it("uses the program of a link made in this run", () => {
    const { payload } = planSeason(
      open2027({ programs: buildRegistryPrograms(), conferences: buildRegistryConferences() }),
    );

    expect(payload.program_links).toHaveLength(362);
    expect(payload.new_programs).toHaveLength(3);
    expect(payload.teams.find((team) => team.name === "Iowa")).toMatchObject({
      program_id: "program-iowa",
      conference_id: "conference-bigTen",
    });
  });

  it("creates the three new programs", () => {
    const { payload, changes } = planSeason(open2027());

    expect(changes.newPrograms.map((program) => program.school)).toEqual([
      "Le Moyne",
      "New Haven",
      "West Florida",
    ]);
    expect(changes.newPrograms[0]).toEqual({ school: "Le Moyne", conference: "NEC" });
    expect(payload.new_programs).toHaveLength(3);
    expect(payload.new_programs[0]).toStrictEqual({ name: "Le Moyne", cbbd_team_id: 140 });
  });

  it("renames a program to CBBD's school", () => {
    const { payload, changes } = planSeason(open2027());

    expect(payload.program_names).toContainEqual({ program_id: "program-albany", name: "UAlbany" });
    expect(payload.program_names.map((entry) => entry.program_id)).not.toContain("program-iowa");
    expect(changes.renamed).toContainEqual({ from: "Albany", to: "UAlbany" });
    expect(changes.renamed).toHaveLength(payload.program_names.length);
  });

  it("swaps a near-white primary colour and reports it", () => {
    const { payload } = planSeason(open2027());

    expect(payload.teams.find((team) => team.name === "North Texas")).toMatchObject({
      primary_color: "#000000",
      secondary_color: "#ffffff",
    });
    expect(issuesOf(open2027(), "North Texas")).toEqual(["colours swapped for readability"]);
  });

  describe("with colour overrides", () => {
    const colourOverrides = { "north-texas": { primary: "#00853e", secondary: "#ffffff" } };
    const north = (payload: SyncSeasonTeamsPayload) => payload.teams.find((team) => team.name === "North Texas");

    it("uses the override instead of CBBD's colours, and says so", () => {
      const { payload, changes } = planSeason(open2027({ colourOverrides }));

      expect(north(payload)).toMatchObject({ primary_color: "#00853e", secondary_color: "#ffffff" });
      expect(payload.teams.find((team) => team.name === "Charlotte")).toMatchObject({ primary_color: "#cfab7a" });
      expect(issuesOf(open2027({ colourOverrides }), "North Texas")).toEqual([]);
      expect(changes.colourOverrides).toEqual([{ school: "North Texas", primary: "#00853e", secondary: "#ffffff" }]);
    });

    it("corrects a season synced without it, once", () => {
      const first = planSeason({ ...synced2027(), colourOverrides });

      expect(first.payload.teams).toEqual([expect.objectContaining({ primary_color: "#00853e" })]);
      expect(first.changes.detailChanges).toEqual([
        { school: "North Texas", field: "primary_color", from: "#000000", to: "#00853e" },
      ]);

      const corrected = changeRow(synced2027(), "North Texas", { primary_color: "#00853e" });
      expect(planSeason({ ...corrected, colourOverrides }).payload.teams).toEqual([]);
    });

    it("leaves a frozen season alone", () => {
      const { payload, changes } = planSeason(frozen2026({ colourOverrides }));

      expect(payload.teams).toEqual([]);
      expect(changes.colourOverrides).toEqual([]);
      expect(changes.differsFromCbbd).toEqual(planSeason(frozen2026()).changes.differsFromCbbd);
    });

    it("rejects a slug that isn't ours", () => {
      const colours = { primary: "#00853e", secondary: "#ffffff" };

      expect(registryErrorOf(open2027({ colourOverrides: { "north-texs": colours } }))).toMatch(
        /"north-texs" is not one of our program slugs/,
      );
    });

    it("applies to a program the same run creates, once", () => {
      const forNew = { "le-moyne": { primary: "#046a38", secondary: "#85714d" } };
      const { payload, changes } = planSeason(open2027({ colourOverrides: forNew }));

      expect(payload.teams.find((team) => team.name === "Le Moyne")).toMatchObject({
        cbbd_team_id: 140,
        primary_color: "#046a38",
        secondary_color: "#85714d",
      });
      expect(changes.colourOverrides).toEqual([{ school: "Le Moyne", ...forNew["le-moyne"] }]);
      expect(planSeason({ ...afterWriting(payload), colourOverrides: forNew }).payload.teams).toEqual([]);
    });

    it("doesn't stop a frozen season that lists a school we have no program for", () => {
      const forNew = { "le-moyne": { primary: "#046a38", secondary: "#85714d" } };

      expect(planSeason(frozen2026({ colourOverrides: forNew })).payload.teams).toEqual([]);
    });

    it("skips a school we know by its logo in a season from before it joined", () => {
      const colourOverrides = { "le-moyne": { primary: "#046a38", secondary: "#85714d" } };
      const cbbdTeams = teams2026.filter((team) => team.school !== "Le Moyne");
      const input = { cbbdTeams, colourOverrides, logoFile: loadLogoFile() };

      expect(planSeason(open2027(input)).changes.colourOverrides).toEqual([]);
      expect(planSeason(frozen2026(input)).payload.teams).toEqual([]);
    });

    it("rejects CBBD's name for a program that has another slug, which would never apply", () => {
      const colours = { primary: "#00853e", secondary: "#ffffff" };

      expect(registryErrorOf(open2027({ colourOverrides: { ualbany: colours } }))).toContain("ualbany");
    });
  });

  describe("with a logo file", () => {
    const logoOf = (input: SeasonInput, name: string) =>
      planSeason(input).payload.teams.find((team) => team.name === name)?.team_logo;

    it("leaves no team of 2027 without a logo or main colour, with the checked-in files", () => {
      const logoFile = loadLogoFile();
      const input = open2027({
        logoFile,
        placeholderLogos: placeholderLogos(logoFile),
        colourOverrides: loadColourOverrides(),
        latestLogos: new Map(),
      });
      const { payload, changes } = planSeason(input);

      const issues = changes.needsAttention.map((entry) => entry.issue);
      expect(issues).not.toContain("no logo");
      expect(issues).not.toContain("no primary colour");
      expect(payload.teams.find((team) => team.name === "Le Moyne")).toMatchObject({
        team_logo: "/team-logos/le-moyne.png",
        primary_color: "#046a38",
        secondary_color: "#85714d",
      });
      expect(logoOf(input, "New Haven")).toBe("/team-logos/new-haven.png");
      expect(logoOf(input, "West Florida")).toBe("/team-logos/west-florida.png");
      expect(logoOf(input, "Iowa")).toBe("/team-logos/bigTen/IowaLogo.png");
    });

    it("reports the teams on the placeholder image, also once it is stored", () => {
      const logoFile = { "le-moyne": "/team-logos/le-moyne.png" };
      const placeholders = { logoFile, placeholderLogos: new Set(["/team-logos/le-moyne.png"]) };

      expect(issuesOf(open2027(placeholders), "Le Moyne")).toEqual(["placeholder logo", "no primary colour"]);
      const stored = { ...afterWriting(planSeason(open2027(placeholders)).payload), ...placeholders };
      expect(planSeason(stored).payload.teams).toEqual([]);
      expect(issuesOf(stored, "Le Moyne")).toEqual(["placeholder logo", "no primary colour"]);
    });

    it("prefers the row's logo, then an earlier season's, then the file's", () => {
      const logoFile = { iowa: "/team-logos/file.png" };
      const latestLogos = new Map([["program-iowa", "/team-logos/earlier.png"]]);
      const missing = changeRow(synced2027(), "Iowa", { team_logo: null });
      const own = changeRow(synced2027(), "Iowa", { team_logo: "/team-logos/own.png", mascot: "Old" });

      expect(logoOf({ ...own, logoFile, latestLogos }, "Iowa")).toBe("/team-logos/own.png");
      expect(logoOf({ ...missing, logoFile, latestLogos }, "Iowa")).toBe("/team-logos/earlier.png");
      expect(logoOf({ ...missing, logoFile, latestLogos: new Map() }, "Iowa")).toBe("/team-logos/file.png");
    });
  });

  it("reports what a snapshot will need", () => {
    expect(issuesOf(open2027(), "Le Moyne")).toEqual(["no logo", "no primary colour"]);
    expect(issuesOf(open2027(), "Iowa")).toEqual([]);
    expect(issuesOf(changeCbbd(open2027(), "Iowa", { mascot: null }), "Iowa")).toEqual(["no mascot"]);
  });

  it("reports a near-white primary colour it can't swap", () => {
    const input = changeCbbd(open2027(), "Iowa", { primaryColor: "ffffff", secondaryColor: "fefefe" });

    expect(planSeason(input).payload.teams.find((team) => team.name === "Iowa")).toMatchObject({
      primary_color: "#ffffff",
      secondary_color: "#fefefe",
    });
    expect(issuesOf(input, "Iowa")).toEqual(["near-white primary colour"]);
  });

  it("lists every program whose conference differs from last season's", () => {
    const { moved } = planSeason(open2027()).changes;

    const keyOf = new Map(Object.entries(linkFile.conferences).map(([key, id]) => [id, key]));
    const abbreviationOf = new Map(cbbdConferences.map((conference) => [conference.id, conference.abbreviation]));
    const expected = ours2026.flatMap(({ slug, name, conference }) => {
      const team = teams2027.find((entry) => entry.school === (linkFile.programs[slug] ?? name));
      if (!team || keyOf.get(team.conferenceId) === conference) return [];
      return [{ school: team.school, from: conference, to: abbreviationOf.get(team.conferenceId) }];
    });
    expect(expected).toHaveLength(27);
    expect(moved).toHaveLength(27);
    expect(moved).toEqual(expect.arrayContaining(expected));
    expect(moved).toContainEqual({ school: "Gonzaga", from: "wcc", to: "Pac-12" });
  });

  it("plans a year that doesn't exist yet the same way", () => {
    expect(planSeason(open2027({ yearExists: false }))).toEqual(planSeason(open2027()));
  });

  it("rejects a new program whose slug is taken", () => {
    const taken = { id: "program-taken", slug: "west-florida", name: "W. Florida", cbbd_team_id: null };

    const message = registryErrorOf(open2027({ programs: [...linkedPrograms(), taken] }));

    expect(message).toContain("West Florida");
    expect(message).toContain('"west-florida"');
  });

  it("rejects two new programs with the same slug", () => {
    const message = registryErrorOf(changeCbbd(open2027(), "New Haven", { school: "-West  Florida!" }));

    expect(message).toContain("-West  Florida!");
    expect(message).toContain('"west-florida"');
  });

  it("rejects a CBBD id listed twice", () => {
    const message = registryErrorOf(changeCbbd(open2027(), "New Haven", { id: 140 }));

    expect(message).toContain("140");
  });

  it("rejects a CBBD team with a blank name", () => {
    const message = registryErrorOf(changeCbbd(open2027(), "New Haven", { id: 987654, school: " " }));

    expect(message).toContain("987654");
  });
});

describe("planSeason, open season with rows", () => {
  it("plans nothing when the rows equal CBBD", () => {
    const { payload, changes } = planSeason(synced2027());

    expect(payload).toStrictEqual({
      year: 2027,
      conference_links: [],
      program_links: [],
      new_programs: [],
      program_names: [],
      teams: [],
    });
    expect(changes).toMatchObject({
      conferenceLinks: 0,
      programLinks: 0,
      newPrograms: [],
      added: [],
      dropped: [],
      renamed: [],
      detailChanges: [],
    });
  });

  it("still lists the season's moves and open problems when nothing is written", () => {
    const { changes } = planSeason(synced2027());

    expect(changes.moved).toHaveLength(27);
    expect(changes.notInCbbd).toEqual([{ name: "St. Francis (PA)" }]);
    expect(issuesOf(synced2027(), "Le Moyne")).toEqual(["no logo", "no primary colour"]);
    expect(summaryOf(synced2027())).toBe("Planned changes: none.");
  });

  it("keeps a stored value that CBBD has as null", () => {
    const input = changeCbbd(synced2027(), "Iowa", { mascot: null, primaryColor: null, secondaryColor: null });

    const { payload, changes } = planSeason(input);

    expect(payload.teams).toEqual([]);
    expect(changes.detailChanges).toEqual([]);
    expect(issuesOf(input, "Iowa")).toEqual([]);
  });

  describe("a stored colour pair CBBD has only partly", () => {
    const BLACK_WHITE = ["#000000", "#ffffff"];

    /** Iowa's colours after the write, and the input with them stored. */
    function planColours(stored: (string | null)[], cbbd: (string | null)[]) {
      const [primary_color, secondary_color] = stored;
      const [primaryColor, secondaryColor] = cbbd;
      const input = changeCbbd(
        changeRow(synced2027(), "Iowa", { primary_color, secondary_color }),
        "Iowa",
        { primaryColor, secondaryColor },
      );
      const planned = planSeason(input).payload.teams;
      const after = planned[0] ?? { primary_color, secondary_color };
      return {
        planned,
        colours: [after.primary_color, after.secondary_color],
        next: changeRow(input, "Iowa", {
          primary_color: after.primary_color,
          secondary_color: after.secondary_color,
        }),
      };
    }

    it.each([
      ["swapped, secondary missing", BLACK_WHITE, ["ffffff", null]],
      ["swapped, primary missing", BLACK_WHITE, [null, "000000"]],
      ["swapped, both missing", BLACK_WHITE, [null, null]],
      ["swapped, both present", BLACK_WHITE, ["ffffff", "000000"]],
      ["not swapped, primary missing", BLACK_WHITE, [null, "ffffff"]],
      ["swapped, stored in short upper-case hex", ["#000", "#FFF"], [null, null]],
    ])("plans no change: %s", (_case, stored, cbbd) => {
      expect(planColours(stored, cbbd).planned).toEqual([]);
    });

    it("keeps the stored dark colour when CBBD's near-white one changes", () => {
      expect(planColours(BLACK_WHITE, ["f5f5f5", null]).colours).toEqual(["#000000", "#f5f5f5"]);
    });

    it("swaps a pair stored unswapped, once", () => {
      const { colours, next } = planColours(["#ffffff", "#123456"], ["ffffff", null]);

      expect(colours).toEqual(["#123456", "#ffffff"]);
      expect(planSeason(next).payload.teams).toEqual([]);
    });
  });

  it.each(["", "  "])("treats the blank CBBD mascot %j as unknown", (mascot) => {
    const input = changeCbbd(synced2027(), "Iowa", { mascot });

    expect(planSeason(input).payload.teams).toEqual([]);
    expect(issuesOf(changeRow(input, "Iowa", { mascot: null }), "Iowa")).toEqual(["no mascot"]);
  });

  it("reports a filled logo and conference", () => {
    const input = changeRow(synced2027(), "Iowa", { team_logo: null, conference_id: null });

    expect(planSeason(input).changes.detailChanges).toEqual([
      { school: "Iowa", field: "team_logo", from: null, to: "/team-logos/bigTen/IowaLogo.png" },
      { school: "Iowa", field: "conference", from: null, to: "bigTen" },
    ]);
  });

  it.each<[string, Partial<RegistryTeam>]>([
    ["name", { name: "Old name" }],
    ["mascot", { mascot: "Old" }],
    ["primary colour", { primary_color: "#111111" }],
    ["secondary colour", { secondary_color: "#111111" }],
    ["logo", { team_logo: null }],
    ["conference", { conference_id: "conference-acc" }],
    ["missing conference", { conference_id: null }],
  ])("shows every rewritten row in a change list: %s", (_column, change) => {
    const synced = synced2027();
    // Rows with a logo to fill; new programs have none.
    const changed = synced.teams.map((row) => (row.team_logo === null ? row : { ...row, ...change }));

    const { payload, changes } = planSeason({ ...synced, previousConferences: new Map(), teams: changed });

    const shown = new Set([
      ...changes.renamed.map((entry) => entry.to),
      ...changes.detailChanges.map((entry) => entry.school),
    ]);
    expect(payload.teams.length).toBeGreaterThan(300);
    expect(payload.teams.filter((team) => !shown.has(team.name))).toEqual([]);
  });

  it("plans and reports only the details that change", () => {
    const input = changeRow(synced2027(), "Iowa", { mascot: "Hawks", secondary_color: null });

    const { payload, changes } = planSeason(input);

    expect(payload.teams.map((team) => team.name)).toEqual(["Iowa"]);
    expect(changes.added).toEqual([]);
    expect(changes.detailChanges).toEqual([
      { school: "Iowa", field: "mascot", from: "Hawks", to: "Hawkeyes" },
      { school: "Iowa", field: "secondary_color", from: null, to: "#fcd116" },
    ]);
  });

  it("clears an item once the value is filled by hand", () => {
    const input = changeRow(synced2027(), "Le Moyne", { primary_color: "#004b33", team_logo: "/logo.png" });

    expect(planSeason(input).payload.teams).toEqual([]);
    expect(issuesOf(input, "Le Moyne")).toEqual([]);
  });

  it("judges a stored 3-digit colour", () => {
    expect(issuesOf(changeRow(synced2027(), "Le Moyne", { primary_color: "#FFF" }), "Le Moyne")).toEqual([
      "no logo",
      "near-white primary colour",
    ]);
  });

  it("keeps the row's own logo and fills a missing one", () => {
    const own = changeRow(synced2027(), "Iowa", { team_logo: "/new-iowa.png" });
    expect(planSeason(own).payload.teams).toEqual([]);

    const missing = changeRow(synced2027(), "Iowa", { team_logo: null });
    expect(planSeason(missing).payload.teams).toMatchObject([
      { name: "Iowa", team_logo: "/team-logos/bigTen/IowaLogo.png" },
    ]);
  });

  it("reports a conference or name corrected during the season", () => {
    const input = changeRow(synced2027(), "Iowa", { name: "Iowa Hawks", conference_id: "conference-acc" });

    const { payload, changes } = planSeason(input);

    expect(payload.teams).toMatchObject([{ name: "Iowa", conference_id: "conference-bigTen" }]);
    expect(payload.program_names).toEqual([]);
    expect(changes.detailChanges).toEqual([{ school: "Iowa", field: "conference", from: "acc", to: "bigTen" }]);
    expect(changes.moved.map((entry) => entry.school)).not.toContain("Iowa");
    expect(changes.renamed).toEqual([{ from: "Iowa Hawks", to: "Iowa" }]);
  });

  it("reports a row CBBD no longer lists and leaves it alone", () => {
    const stFrancis = buildRegistryTeams().filter((team) => team.name === "St. Francis (PA)");
    const input = synced2027();

    const { payload, changes } = planSeason({ ...input, teams: [...input.teams, ...stFrancis] });

    expect(changes.dropped).toEqual([{ name: "St. Francis (PA)" }]);
    expect(changes.notInCbbd).toEqual([]);
    expect(payload.teams).toEqual([]);
  });

  it("rejects a row whose program has no match instead of adding the school twice", () => {
    const byHand = { id: "program-new-haven-chargers", slug: "new-haven-chargers", name: "New Haven Chargers" };
    const [row] = buildRegistryTeams();
    const input = open2027();

    const message = registryErrorOf({
      ...input,
      programs: [...input.programs, { ...byHand, cbbd_team_id: null }],
      teams: [{ ...row, id: "team-by-hand", program_id: byHand.id, name: byHand.name }],
    });

    expect(message).toContain("New Haven Chargers");
    expect(message).toContain("pipeline/config/cbbd-links.json");
    expect(message).toContain("delete");
  });

  describe("a school that takes the name of a row CBBD no longer lists", () => {
    /** St. Francis (PA)'s row is kept, and CBBD gives its name to Iowa, in the Big Ten. */
    function takenName(keptConference: string): SeasonInput {
      const kept = buildRegistryTeams().filter((team) => team.name === "St. Francis (PA)");
      const input = changeCbbd(synced2027(), "Iowa", { school: "St. Francis (PA)" });
      return { ...input, teams: [...input.teams, { ...kept[0], conference_id: keptConference }] };
    }

    it("is rejected in the same conference, where the database allows a name once", () => {
      const message = registryErrorOf(takenName("conference-bigTen"));

      expect(message).toContain("St. Francis (PA)");
      expect(message).toContain("bigTen");
    });

    it("is planned in another conference", () => {
      expect(planSeason(takenName("conference-nec")).payload.teams.map((team) => team.name)).toEqual([
        "St. Francis (PA)",
      ]);
    });
  });

  it("rejects a row that has no program", () => {
    const message = registryErrorOf(changeRow(synced2027(), "Iowa", { program_id: null }));

    expect(message).toContain("Iowa");
    expect(message).toContain("link_team_programs()");
  });
});

/** The summary line of the report on this input's plan. */
function summaryOf(input: SeasonInput): string {
  const { season, frozen, yearExists } = input;
  const { changes } = planSeason(input);
  return renderSyncReport({ season, frozen, yearExists, mode: "dry run", changes }).split("\n\n")[1];
}

/** How many entries each part of the payload would write, leaving out the empty ones. */
function writesOf(input: SeasonInput): Record<string, number> {
  const { conference_links, program_links, new_programs, program_names, teams } = planSeason(input).payload;
  const parts = { conference_links, program_links, new_programs, program_names, teams };
  return Object.fromEntries(
    Object.entries(parts).flatMap(([part, entries]) => (entries.length ? [[part, entries.length]] : [])),
  );
}

describe("planSeason, what the report calls pending", () => {
  it("lists a corrected conference as a change, not as a move", () => {
    const input = changeRow(synced2027(), "Iowa", { conference_id: "conference-acc" });

    const { payload, changes } = planSeason(input);

    expect(changes.detailChanges).toEqual([{ school: "Iowa", field: "conference", from: "acc", to: "bigTen" }]);
    expect(payload.teams.map((team) => team.name)).toEqual(["Iowa"]);
    expect(changes.moved.map((entry) => entry.school)).not.toContain("Iowa");
    expect(summaryOf(input)).toBe("Planned changes: 1 detail change.");
  });

  it("lists a move already stored as a move only, with nothing to write", () => {
    const input = synced2027();

    const { payload, changes } = planSeason(input);

    expect(changes.moved).toContainEqual({ school: "Gonzaga", from: "wcc", to: "Pac-12" });
    expect(changes.detailChanges).toEqual([]);
    expect(payload.teams).toEqual([]);
    expect(writesOf(input)).toEqual({});
    expect(summaryOf(input)).toBe("Planned changes: none.");
  });

  const without = (input: SeasonInput, name: string): SeasonInput => ({
    ...input,
    teams: input.teams.filter((team) => team.name !== name),
  });
  const changeProgram = (input: SeasonInput, slug: string, change: Partial<RegistryProgram>): SeasonInput => ({
    ...input,
    programs: input.programs.map((program) => (program.slug === slug ? { ...program, ...change } : program)),
  });

  it.each<[string, () => SeasonInput, Record<string, number>, string]>([
    [
      "conference link",
      () => {
        const input = synced2027();
        const conferences = input.conferences.map((conference) =>
          conference.key === "bigTen" ? { ...conference, cbbd_conference_id: null } : conference,
        );
        return { ...input, conferences };
      },
      { conference_links: 1 },
      "1 conference link",
    ],
    [
      "program link",
      () => changeProgram(synced2027(), "iowa", { cbbd_team_id: null }),
      { program_links: 1 },
      "1 program link",
    ],
    [
      // A new program always comes with its team row.
      "new program",
      () => {
        const input = without(synced2027(), "Le Moyne");
        return { ...input, programs: input.programs.filter((program) => program.name !== "Le Moyne") };
      },
      { new_programs: 1, teams: 1 },
      "1 new program, 1 team added",
    ],
    ["program rename", () => changeProgram(synced2027(), "iowa", { name: "Iowa Hawks" }), { program_names: 1 }, "1 rename"],
    ["added team", () => without(synced2027(), "Iowa"), { teams: 1 }, "1 team added"],
    ["row rename", () => changeRow(synced2027(), "Iowa", { name: "Iowa Hawks" }), { teams: 1 }, "1 rename"],
    ["mascot", () => changeRow(synced2027(), "Iowa", { mascot: "Hawks" }), { teams: 1 }, "1 detail change"],
    ["logo", () => changeRow(synced2027(), "Iowa", { team_logo: null }), { teams: 1 }, "1 detail change"],
    ["conference", () => changeRow(synced2027(), "Iowa", { conference_id: "conference-acc" }), { teams: 1 }, "1 detail change"],
  ])("names the only write, a %s, in the summary", (_kind, build, writes, line) => {
    const input = build();

    expect(writesOf(input)).toEqual(writes);
    expect(summaryOf(input)).toBe(`Planned changes: ${line}.`);
  });

  it("lists each old name when the program's and the row's differ", () => {
    const row = changeRow(synced2027(), "Iowa", { name: "Iowa Hawkeyes" });
    const input = changeProgram(row, "iowa", { name: "Iowa Hawks" });

    expect(planSeason(input).changes.renamed).toEqual([
      { from: "Iowa Hawks", to: "Iowa" },
      { from: "Iowa Hawkeyes", to: "Iowa" },
    ]);
    expect(writesOf(input)).toEqual({ program_names: 1, teams: 1 });
    expect(summaryOf(input)).toBe("Planned changes: 2 renames.");
  });

  it("lists an old name once when the program and the row share it", () => {
    const input = changeProgram(changeRow(synced2027(), "Iowa", { name: "Iowa Hawks" }), "iowa", {
      name: "Iowa Hawks",
    });

    expect(planSeason(input).changes.renamed).toEqual([{ from: "Iowa Hawks", to: "Iowa" }]);
    expect(summaryOf(input)).toBe("Planned changes: 1 rename.");
  });
});
