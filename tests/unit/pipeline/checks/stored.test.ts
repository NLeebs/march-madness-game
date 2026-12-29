import { describe, expect, it } from "vitest";
import { checkSnapshot, readStoredChecks, storedChecks } from "@/pipeline/checks";
import { buildSeasonChanges, buildStoredChecks, buildTeamStatColumns } from "@/tests/factories";

describe("readStoredChecks", () => {
  it.each([[{}], [null], [undefined], ["text"], [[]], [{ version: 2 }], [{ version: 1 }], [{ differences: 0, source: "firebase" }]])(
    "has no details in %j",
    (value) => {
      expect(readStoredChecks(value)).toBeNull();
    },
  );

  it("reads back what was stored", () => {
    const checks = buildStoredChecks({
      leftOut: [{ game: 1, teams: "Birch at Alder", date: "2027-01-01", reason: "no box score yet" }],
      holds: ["2 of 100 games are missing"],
      biggestChanges: [{ school: "Alder", stat: "rpi_rank", from: 1, to: 4 }],
    });

    expect(readStoredChecks(JSON.parse(JSON.stringify(checks)))).toEqual(checks);
  });

  it("refuses a stat we don't have", () => {
    const checks = { ...buildStoredChecks(), biggestChanges: [{ school: "Alder", stat: "height", from: 1, to: 4 }] };

    expect(readStoredChecks(checks)).toBeNull();
  });
});

describe("storedChecks", () => {
  it("names the teams and the US day of a left-out game", () => {
    const schools = new Map([
      [1, "Alder"],
      [2, "Birch"],
    ]);
    const built = {
      teams: [{ cbbdTeamId: 1, gamesCounted: 10, ...buildTeamStatColumns() }],
      gamesCounted: 98,
      // 9 p.m. on January 1 in the East.
      leftOut: [
        { id: 7, startDate: "2027-01-02T02:00:00.000Z", homeTeamId: 1, awayTeamId: 2, reason: "no box score yet" },
      ],
      gamesNotFinal: 1,
      rowsWithoutPossessions: 3,
    };
    const empty = { conference_links: [], program_links: [], new_programs: [], program_names: [], teams: [] };
    const result = checkSnapshot({
      built,
      plan: { payload: { year: 2027, ...empty }, changes: buildSeasonChanges() },
      frozen: false,
      final: false,
      schools,
      previous: null,
    });

    const stored = storedChecks(built, result, schools);

    expect(stored).toEqual({
      version: 1,
      gamesCounted: 98,
      gamesNotFinal: 1,
      rowsWithoutPossessions: 3,
      leftOut: [{ game: 7, teams: "Birch at Alder", date: "2027-01-01", reason: "no box score yet" }],
      holds: [expect.stringMatching(/missing/)],
      lines: result.lines,
      biggestChanges: [],
    });
    expect(readStoredChecks(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });
});
