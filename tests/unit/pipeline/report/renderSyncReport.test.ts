import { describe, expect, it } from "vitest";
import type { SeasonChanges } from "@/pipeline/registry";
import { renderSyncReport } from "@/pipeline/report";

function buildChanges(overrides: Partial<SeasonChanges> = {}): SeasonChanges {
  return {
    conferenceLinks: 0,
    programLinks: 0,
    newPrograms: [],
    added: [],
    dropped: [],
    notInCbbd: [],
    moved: [],
    renamed: [],
    detailChanges: [],
    differsFromCbbd: [],
    cbbdOnly: [],
    needsAttention: [],
    colourOverrides: [],
    conferenceNames: [],
    ...overrides,
  };
}

type ReportInput = Parameters<typeof renderSyncReport>[0];

function render(overrides: Partial<ReportInput> = {}): string {
  return renderSyncReport({
    season: 2027,
    frozen: false,
    yearExists: true,
    mode: "dry run",
    changes: buildChanges(),
    ...overrides,
  });
}

function renderChanges(overrides: Partial<SeasonChanges>, input: Partial<ReportInput> = {}): string {
  return render({ ...input, changes: buildChanges(overrides) });
}

/** The lines under one `##` header, up to the next one. */
function section(report: string, header: string): string {
  const start = report.indexOf(`## ${header}\n`);
  expect(start, `no "## ${header}" section in:\n${report}`).toBeGreaterThanOrEqual(0);
  return report.slice(start).split("\n## ")[0];
}

describe("renderSyncReport", () => {
  it("renders only the title, summary and API calls when nothing changed", () => {
    expect(render({ calls: { used: 3, remaining: 997 } })).toBe(
      [
        "# Team sync 2027 (open, dry run)",
        "Planned changes: none.",
        "## API calls",
        "used this run: 3, left this month: 997",
      ].join("\n\n"),
    );
  });

  it("says in the title when a write had nothing to write", () => {
    expect(render({ mode: "nothing to write" }).split("\n")[0]).toBe("# Team sync 2027 (open, nothing to write)");
  });

  it("leaves out API calls when they are not given, and says so when the rest is unknown", () => {
    expect(render()).not.toContain("## API calls");
    expect(render({ calls: { used: 0, remaining: null } })).toContain(
      "used this run: 0, left this month: unknown",
    );
  });

  it("counts the changes to write in the summary", () => {
    const report = renderChanges({
      conferenceLinks: 2,
      programLinks: 1,
      newPrograms: [{ school: "New School", conference: "WAC" }],
      added: [
        { school: "New School", conference: "WAC" },
        { school: "Gonzaga", conference: "Pac-12" },
      ],
      renamed: [{ from: "Houston Baptist", to: "Houston Christian" }],
      detailChanges: [{ school: "Gonzaga", field: "mascot", from: null, to: "Bulldogs" }],
    });

    expect(report).toContain(
      "Planned changes: 2 conference links, 1 program link, 1 new program, 2 teams added, 1 rename, 1 detail change.",
    );
  });

  it("does not count moves, and says they are not the list of writes", () => {
    const report = renderChanges({ moved: [{ school: "Gonzaga", from: "wcc", to: "Pac-12" }] });

    expect(report).toContain("Planned changes: none.");
    expect(section(report, "Moved conference")).toBe(
      [
        "## Moved conference",
        "Moves since last season. This is not the list of writes: the conference changes this run writes are under Teams added and Detail changes.",
        "- Gonzaga: wcc -> Pac-12",
      ].join("\n\n"),
    );
  });

  it("does not count last season's teams that CBBD doesn't list", () => {
    const report = renderChanges({ notInCbbd: [{ name: "St. Francis (PA)" }] });

    expect(report).toContain("Planned changes: none.");
    expect(section(report, "In last season, not in CBBD this season")).toBe(
      "## In last season, not in CBBD this season\n\n- St. Francis (PA)",
    );
  });

  it("says when the season is frozen, and that differences are not changed", () => {
    const report = renderChanges(
      { differsFromCbbd: [{ name: "Gonzaga", field: "mascot", ours: "Bulldogs", cbbd: "Zags" }] },
      { season: 2026, frozen: true },
    );

    expect(report.split("\n")[0]).toBe("# Team sync 2026 (frozen, dry run)");
    expect(section(report, "Differs from CBBD (not changed: 2026 is frozen)")).toContain(
      "- Gonzaga: mascot: ours Bulldogs, CBBD Zags",
    );
  });

  it("words teams that only one side has, and missing values, plainly", () => {
    const report = renderChanges(
      {
        differsFromCbbd: [
          { name: "Chicago State", field: "name", ours: "Chicago State", cbbd: null },
          { name: "Houston Baptist", field: "name", ours: "Houston Baptist", cbbd: "Houston Christian" },
          { name: "Gonzaga", field: "secondary_color", ours: null, cbbd: "#c8102e" },
        ],
        cbbdOnly: ["West Georgia"],
      },
      { season: 2026, frozen: true },
    );
    const differs = section(report, "Differs from CBBD (not changed: 2026 is frozen)");

    expect(differs).toContain("- Chicago State: CBBD doesn't list this team this season");
    expect(differs).toContain("- Houston Baptist: name: ours Houston Baptist, CBBD Houston Christian");
    expect(differs).toContain("- Gonzaga: secondary_color: ours none, CBBD #c8102e");
    expect(differs).toContain("- West Georgia: CBBD lists this team, we have no row for it this season");
  });

  it("shows the differences section for a season with only CBBD-only teams", () => {
    const report = renderChanges({ cbbdOnly: ["West Georgia"] }, { season: 2026, frozen: true });

    expect(section(report, "Differs from CBBD (not changed: 2026 is frozen)")).toContain("- West Georgia:");
  });

  it("says --write needs the season's years row when there is none", () => {
    const report = render({ season: 2028, yearExists: false });

    expect(report.split("\n")[0]).toBe("# Team sync 2028 (no years row yet, dry run)");
    expect(report).toContain(
      "`--write` needs the 2028 years row (created January 1 by stats.add_current_year()).",
    );
  });

  it("renders every section of an open season, in order", () => {
    const report = renderChanges(
      {
        conferenceLinks: 31,
        programLinks: 364,
        newPrograms: [{ school: "New School", conference: "WAC" }],
        added: [{ school: "West Georgia", conference: "ASUN" }],
        dropped: [{ name: "Chicago State" }],
        notInCbbd: [{ name: "St. Francis (PA)" }],
        moved: [{ school: "Gonzaga", from: "wcc", to: "Pac-12" }],
        renamed: [{ from: "Houston Baptist", to: "Houston Christian" }],
        detailChanges: [{ school: "Gonzaga", field: "team_logo", from: null, to: "gonzaga.png" }],
        needsAttention: [{ school: "West Georgia", issue: "no logo file" }],
        colourOverrides: [{ school: "North Texas", primary: "#00853e", secondary: "#ffffff" }],
        conferenceNames: [{ key: "american", ours: "American Athletic", cbbd: "American" }],
      },
      {
        mode: "written",
        calls: { used: 3, remaining: 997 },
        result: {
          conferences_linked: 31,
          programs_linked: 364,
          programs_created: 1,
          programs_renamed: 1,
          teams_inserted: 1,
          teams_updated: 0,
        },
      },
    );

    expect(report.split("\n")[0]).toBe("# Team sync 2027 (open, written)");
    expect(report.match(/^## .*$/gm)).toEqual([
      "## Links",
      "## New programs",
      "## Teams added",
      "## Dropped by CBBD",
      "## In last season, not in CBBD this season",
      "## Moved conference",
      "## Renamed",
      "## Detail changes",
      "## Needs attention before a snapshot",
      "## Colours (ours kept)",
      "## Conference names (ours kept)",
      "## Written",
      "## API calls",
    ]);
    expect(section(report, "Links")).toContain("- Conference links: 31\n- Program links: 364");
    expect(section(report, "New programs")).toContain("- New School (WAC)");
    expect(section(report, "Teams added")).toContain("- West Georgia (ASUN)");
    expect(section(report, "Dropped by CBBD")).toContain("Their rows are kept.\n\n- Chicago State");
    expect(section(report, "In last season, not in CBBD this season")).toContain("- St. Francis (PA)");
    expect(section(report, "Renamed")).toContain("- Houston Baptist -> Houston Christian");
    expect(section(report, "Detail changes")).toContain("- Gonzaga: team_logo none -> gonzaga.png");
    expect(section(report, "Needs attention before a snapshot")).toContain("- West Georgia: no logo file");
    expect(section(report, "Colours (ours kept)")).toContain("- North Texas: #00853e, #ffffff");
    expect(section(report, "Conference names (ours kept)")).toContain(
      "- american: ours American Athletic, CBBD American",
    );
    expect(section(report, "Written")).toContain(
      [
        "- Conferences linked: 31",
        "- Programs linked: 364",
        "- Programs created: 1",
        "- Programs renamed: 1",
        "- Teams inserted: 1",
        "- Teams updated: 0",
      ].join("\n"),
    );
  });
});
