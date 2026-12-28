// @vitest-environment node
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCbbdClient, type CbbdClientOptions } from "@/pipeline/sources/cbbd";
import { buildCbbdBoxScorePair, buildCbbdGame } from "@/tests/factories";
import infoFixture from "@/tests/fixtures/cbbd/info.json";

const UNTIL = "2026-03-16T03:59:59.000Z";
const at = (hour: number) => new Date(Date.UTC(2025, 11, 1, hour)).toISOString();
/** One game per given hour, ids from 1. */
const gamesAt = (...hours: number[]) => hours.map((hour, i) => buildCbbdGame({ id: i + 1, startDate: at(hour) }));
/** Seven games; the third and fourth start together, where a page of three ends. */
const SEVEN = gamesAt(0, 1, 2, 2, 3, 4, 5);

const json = (body: unknown) => new Response(JSON.stringify(body));

/** Answers like CBBD: the date range is inclusive, rows come in start order, cut without notice at `limit`. */
function fakeApi(rows: { startDate: string }[], { limit = 3000, remaining = 1000 } = {}) {
  const urls: URL[] = [];
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === "/info") return json({ ...infoFixture, remainingCalls: remaining - urls.length });
    urls.push(url);
    const from = Date.parse(url.searchParams.get("startDateRange") ?? "2000-01-01");
    const until = Date.parse(url.searchParams.get("endDateRange") ?? "");
    const inRange = rows.filter(({ startDate }) => Date.parse(startDate) >= from && Date.parse(startDate) <= until);
    return json(inRange.sort((a, b) => Date.parse(a.startDate) - Date.parse(b.startDate)).slice(0, limit));
  });
  return { fetch, urls };
}

describe("CBBD paged requests", () => {
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "cbbd-"));
  });

  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  function client({ fetch }: ReturnType<typeof fakeApi>, options: Partial<CbbdClientOptions> = {}) {
    return createCbbdClient({
      apiKey: "test-key",
      cacheDir,
      fetch,
      now: () => new Date("2026-12-28T15:00:00Z"),
      sleep: async () => {},
      ...options,
    });
  }

  it("returns every game once across overlapping pages", async () => {
    await expect(client(fakeApi(SEVEN, { limit: 3 })).games(2026, UNTIL)).resolves.toEqual(SEVEN);
  });

  it("returns both rows of a game split by a page edge", async () => {
    const rows = gamesAt(0, 1, 2, 3).flatMap(buildCbbdBoxScorePair);
    const api = fakeApi(rows, { limit: 3 });

    await expect(client(api).teamBoxScores(2026, UNTIL)).resolves.toEqual(rows);
    expect(api.urls[0].pathname).toBe("/games/teams");
  });

  it.each([3, 4, 100])("is complete when the server sends %i rows a page", async (limit) => {
    const games = await client(fakeApi(SEVEN, { limit })).games(2026, UNTIL);

    expect(games.map((game) => game.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("sends the season, the end and the last start date", async () => {
    const api = fakeApi(SEVEN, { limit: 3 });
    await client(api).games(2026, UNTIL);

    const queries = api.urls.map((url) => Object.fromEntries(url.searchParams));
    expect(api.urls[0].pathname).toBe("/games");
    expect(queries[0]).toEqual({ season: "2026", endDateRange: UNTIL });
    expect(queries[1]).toEqual({ season: "2026", startDateRange: at(2), endDateRange: UNTIL });
  });

  it("stops after the page that brings nothing new", async () => {
    const api = fakeApi(gamesAt(0, 1));
    const cbbd = client(api);

    await expect(cbbd.games(2026, UNTIL)).resolves.toHaveLength(2);
    expect(cbbd.billableCalls()).toBe(2);
  });

  it("returns an empty list for a season without games", async () => {
    const cbbd = client(fakeApi([]));

    await expect(cbbd.games(2026, UNTIL)).resolves.toEqual([]);
    expect(cbbd.billableCalls()).toBe(1);
  });

  it("fails when a whole page starts at the same time", async () => {
    const together = Array.from({ length: 1001 }, (_, i) => buildCbbdGame({ id: i + 1 }));

    await expect(client(fakeApi(together, { limit: 1000 })).games(2026, UNTIL)).rejects.toThrow(/can't page past/);
  });

  it("fails after 20 pages", async () => {
    const api = fakeApi(gamesAt(...Array.from({ length: 60 }, (_, i) => i)), { limit: 2 });

    await expect(client(api).games(2026, UNTIL)).rejects.toThrow(/more than 20 pages/);
    expect(api.urls).toHaveLength(20);
  });

  it("checks the budget before each page, and later resumes from the pages it has", async () => {
    const first = fakeApi(SEVEN, { limit: 3, remaining: 201 });
    await expect(client(first).games(2026, UNTIL)).rejects.toThrow(/budget guard/);
    expect(first.urls).toHaveLength(1);

    const second = fakeApi(SEVEN, { limit: 3 });
    await expect(client(second).games(2026, UNTIL)).resolves.toEqual(SEVEN);
    expect(second.urls[0].searchParams.get("startDateRange")).toBe(at(2));
  });

  it("makes no billable call for the same season and end on the same day", async () => {
    await client(fakeApi(SEVEN, { limit: 3 })).games(2026, UNTIL);
    const again = client(fakeApi([], { remaining: 0 }));

    await expect(again.games(2026, UNTIL)).resolves.toEqual(SEVEN);
    expect(again.billableCalls()).toBe(0);
  });

  it("fetches again for another end", async () => {
    await client(fakeApi(SEVEN)).games(2026, UNTIL);
    const other = client(fakeApi(SEVEN));

    await expect(other.games(2026, at(1))).resolves.toHaveLength(2);
    expect(other.billableCalls()).toBe(2);
  });

  it("fetches again with refresh", async () => {
    await client(fakeApi(SEVEN)).games(2026, UNTIL);
    const refreshed = client(fakeApi(SEVEN), { refresh: true });

    await refreshed.games(2026, UNTIL);
    expect(refreshed.billableCalls()).toBe(2);
  });

  it("writes cache file names Windows accepts", async () => {
    const cbbd = client(fakeApi(SEVEN, { limit: 3 }));
    await cbbd.games(2026, UNTIL);
    await cbbd.teamBoxScores(2026, at(-1));

    const files = await readdir(join(cacheDir, "2026-12-28"));
    expect(files).toContain("games-season=2026-endDateRange=2026-03-16T035959.000Z.json");
    expect(files.filter((name) => !/^[\w.=-]+$/.test(name))).toEqual([]);
    expect(files.some((name) => name.startsWith("games-teams-"))).toBe(true);
  });
});
