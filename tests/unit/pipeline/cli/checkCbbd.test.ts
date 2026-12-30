// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkCbbd } from "@/pipeline/cli/checkCbbd";
import { CbbdError } from "@/pipeline/sources/cbbd";
import { buildCbbdBoxScorePair, buildCbbdGame } from "@/tests/factories";
import teams2026 from "@/tests/fixtures/cbbd/teams-2026.json";

const TEAMS = [1, 2, 3].map((id) => ({ ...teams2026[0], id, school: `School ${id}` }));
const GAMES = [
  [1, 2],
  [2, 3],
  [3, 1],
].map(([homeTeamId, awayTeamId], index) => buildCbbdGame({ id: index + 1, homeTeamId, awayTeamId }));
const UNTIL = "2026-03-16T10:00:00.000Z";

function fakeClient() {
  return {
    reserve: vi.fn(async () => ({ uncached: 2, remainingCalls: 900 })),
    teams: vi.fn(async () => TEAMS),
    conferences: vi.fn(async () => [{ id: 2, name: "ACC", abbreviation: "ACC", shortName: "ACC" }]),
    games: vi.fn(async () => GAMES),
    teamBoxScores: vi.fn(async () => GAMES.flatMap(buildCbbdBoxScorePair)),
  };
}

let client: ReturnType<typeof fakeClient>;
beforeEach(() => {
  client = fakeClient();
});

describe("checkCbbd", () => {
  it("fetches the season up to the end of the day, builds its stats and counts them", async () => {
    const report = await checkCbbd(client, 2026, "2026-03-15");

    expect(client.reserve).toHaveBeenCalledExactlyOnceWith([
      { endpoint: "teams", season: 2026 },
      { endpoint: "conferences" },
    ]);
    expect(client.teams).toHaveBeenCalledExactlyOnceWith(2026);
    expect(client.conferences).toHaveBeenCalledOnce();
    expect(client.games).toHaveBeenCalledExactlyOnceWith(2026, UNTIL);
    expect(client.teamBoxScores).toHaveBeenCalledExactlyOnceWith(2026, UNTIL);
    expect(report).toContain("2026-03-15");
    expect(report).toContain("Teams: 3");
    expect(report).toContain("Games counted: 3");
  });

  it("passes on what CBBD's client says", async () => {
    client.conferences.mockRejectedValue(new CbbdError("invalid response: 0.name: Required", 200));

    await expect(checkCbbd(client, 2026, "2026-03-15")).rejects.toThrow("invalid response: 0.name: Required");
  });

  it("passes on what the stats can't be made of", async () => {
    client.games.mockResolvedValue([...GAMES, GAMES[0]]);

    await expect(checkCbbd(client, 2026, "2026-03-15")).rejects.toThrow("game 1 is listed twice");
  });

  it("fails when no game counts", async () => {
    client.games.mockResolvedValue([]);
    client.teamBoxScores.mockResolvedValue([]);

    await expect(checkCbbd(client, 2026, "2026-03-15")).rejects.toThrow("no game that counts");
  });
});
