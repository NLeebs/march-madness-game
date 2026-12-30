// @vitest-environment node
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CbbdError,
  createCbbdClient,
  type CbbdClientOptions,
  type CbbdRequest,
} from "@/pipeline/sources/cbbd";
import conferencesFixture from "@/tests/fixtures/cbbd/conferences.json";
import infoFixture from "@/tests/fixtures/cbbd/info.json";
import teamsFixture from "@/tests/fixtures/cbbd/teams-2027.json";

const BASE = "https://api.collegebasketballdata.com";
const TEAMS_2027: CbbdRequest = { endpoint: "teams", season: 2027 };
const CONFERENCES: CbbdRequest = { endpoint: "conferences" };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Reply = () => Response;

/** Replies to /info from `info`, and to every other request from the queue (then with the fixtures). */
function fakeApi({ queue = [], info = () => json(infoFixture) }: { queue?: Reply[]; info?: Reply } = {}) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = String(input);
    if (url === `${BASE}/info`) return info();
    const next = queue.shift();
    if (next) return next();
    return json(url.startsWith(`${BASE}/teams`) ? teamsFixture : conferencesFixture);
  });
}

const infoWith = (remainingCalls: number | null) => () => json({ ...infoFixture, remainingCalls });

const dataUrls = (fetch: ReturnType<typeof fakeApi>) =>
  fetch.mock.calls.map(([input]) => String(input)).filter((url) => url !== `${BASE}/info`);

describe("createCbbdClient", () => {
  let cacheDir: string;
  let sleeps: number[];

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "cbbd-"));
    sleeps = [];
  });

  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  function client(fetch: typeof globalThis.fetch, options: Partial<CbbdClientOptions> = {}) {
    return createCbbdClient({
      apiKey: "test-key",
      cacheDir,
      fetch,
      now: () => new Date("2026-12-22T15:00:00Z"),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      ...options,
    });
  }

  const todaysTeams = () => join(cacheDir, "2026-12-22", "teams-season=2027.json");

  async function reservedTeams(fetch: typeof globalThis.fetch, options: Partial<CbbdClientOptions> = {}) {
    const cbbd = client(fetch, options);
    await cbbd.reserve([TEAMS_2027]);
    return cbbd;
  }

  async function writeCache(file: string, content: string) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }

  async function rejection(promise: Promise<unknown>): Promise<CbbdError> {
    const error = await promise.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(CbbdError);
    return error as CbbdError;
  }

  it.each(["", "  "])("needs a key, not %j", (apiKey) => {
    const create = () => client(fakeApi(), { apiKey });

    expect(create).toThrow(CbbdError);
    expect(create).toThrow("CBBD_API_KEY is not set");
  });

  it("sends the key as a bearer token to the CBBD URL", async () => {
    const fetch = fakeApi();
    const cbbd = await reservedTeams(fetch);

    await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

    const call = fetch.mock.calls.find(([input]) => String(input) === `${BASE}/teams?season=2027`);
    expect(new Headers(call?.[1]?.headers).get("Authorization")).toBe("Bearer test-key");
  });

  it("returns the conferences", async () => {
    const fetch = fakeApi();
    const cbbd = client(fetch);
    await cbbd.reserve([CONFERENCES]);

    await expect(cbbd.conferences()).resolves.toEqual(conferencesFixture);

    expect(dataUrls(fetch)).toEqual([`${BASE}/conferences`]);
    expect(await readdir(join(cacheDir, "2026-12-22"))).toEqual(["conferences.json"]);
  });

  describe("budget guard", () => {
    it("refuses when the run would leave fewer than 200 calls", async () => {
      const fetch = fakeApi({ info: infoWith(201) });
      const cbbd = client(fetch);

      const error = await rejection(cbbd.reserve([TEAMS_2027, CONFERENCES]));

      expect(error.message).toContain("201");
      expect(error.message).toContain("200");
      await expect(cbbd.teams(2027)).rejects.toThrow("request not reserved");
      expect(dataUrls(fetch)).toEqual([]);
    });

    it("allows a run that leaves exactly 200 calls", async () => {
      const cbbd = client(fakeApi({ info: infoWith(202) }));

      await expect(cbbd.reserve([TEAMS_2027, CONFERENCES])).resolves.toEqual({
        uncached: 2,
        remainingCalls: 202,
      });
    });

    it("never refuses a fully cached run", async () => {
      await writeCache(todaysTeams(), JSON.stringify(teamsFixture));
      await writeCache(
        join(cacheDir, "2026-12-22", "conferences.json"),
        JSON.stringify(conferencesFixture),
      );
      const cbbd = client(fakeApi({ info: infoWith(50) }));

      await expect(cbbd.reserve([TEAMS_2027, CONFERENCES])).resolves.toEqual({
        uncached: 0,
        remainingCalls: 50,
      });
    });

    it("passes an unlimited tier", async () => {
      const cbbd = client(fakeApi({ info: infoWith(null) }));

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toEqual({
        uncached: 1,
        remainingCalls: null,
      });
    });

    it("counts a repeated request once", async () => {
      const cbbd = client(fakeApi());

      await expect(cbbd.reserve([TEAMS_2027, TEAMS_2027])).resolves.toMatchObject({ uncached: 1 });
    });

    it("counts what is reserved and not yet fetched", async () => {
      const cbbd = client(fakeApi({ info: infoWith(201) }));
      await cbbd.reserve([TEAMS_2027]);

      const error = await rejection(cbbd.reserve([CONFERENCES]));

      expect(error.message).toContain("201 calls remaining and this run needs 2");
    });

    it("counts a request reserved twice once", async () => {
      const cbbd = client(fakeApi({ info: infoWith(201) }));
      await cbbd.reserve([TEAMS_2027]);

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 1 });
    });

    it("no longer counts a reservation once it is fetched", async () => {
      const cbbd = client(fakeApi({ info: infoWith(201) }));
      await cbbd.reserve([TEAMS_2027]);
      await cbbd.teams(2027);

      await expect(cbbd.reserve([CONFERENCES])).resolves.toMatchObject({ uncached: 1 });
    });

    it("refuses an uncached request that was not reserved, without fetching", async () => {
      const fetch = fakeApi();
      const cbbd = client(fetch);

      await expect(cbbd.teams(2027)).rejects.toThrow("request not reserved");
      expect(fetch).not.toHaveBeenCalled();
    });

    it("never caches info and never needs a reservation for it", async () => {
      const fetch = fakeApi();
      const cbbd = client(fetch);

      await cbbd.info();
      await expect(cbbd.info()).resolves.toMatchObject({ remainingCalls: 1000 });

      expect(fetch).toHaveBeenCalledTimes(2);
      expect(await readdir(cacheDir)).toEqual([]);
      expect(cbbd.billableCalls()).toBe(0);
    });
  });

  describe("daily cache", () => {
    it("answers a second client on the same day from disk", async () => {
      const first = await reservedTeams(fakeApi());
      await first.teams(2027);

      expect(JSON.parse(await readFile(todaysTeams(), "utf8"))).toEqual(teamsFixture);
      expect(await readdir(dirname(todaysTeams()))).toEqual(["teams-season=2027.json"]);

      const fetch = fakeApi();
      const second = client(fetch);
      await expect(second.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 0 });
      await expect(second.teams(2027)).resolves.toEqual(teamsFixture);

      expect(dataUrls(fetch)).toEqual([]);
      expect(first.billableCalls()).toBe(1);
      expect(second.billableCalls()).toBe(0);
    });

    it("ignores today's file with refresh, but not what it fetched itself", async () => {
      await writeCache(todaysTeams(), "[]");
      const fetch = fakeApi();
      const cbbd = client(fetch, { refresh: true });

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 1 });
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

      expect(dataUrls(fetch)).toHaveLength(1);
      expect(JSON.parse(await readFile(todaysTeams(), "utf8"))).toEqual(teamsFixture);
    });

    it("does not use yesterday's file", async () => {
      await writeCache(join(cacheDir, "2026-12-21", "teams-season=2027.json"), "[]");
      const cbbd = client(fakeApi());

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 1 });
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);
    });

    it("keeps one cache day for a run that crosses midnight UTC", async () => {
      await writeCache(todaysTeams(), JSON.stringify(teamsFixture));
      const times = ["2026-12-22T23:59:59Z", "2026-12-23T00:00:01Z"];
      const fetch = fakeApi();
      const cbbd = client(fetch, { now: () => new Date(times.length > 1 ? times.shift()! : times[0]) });

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 0 });
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

      expect(dataUrls(fetch)).toEqual([]);
    });

    it.each([
      ["with", true],
      ["without", false],
    ])("keeps a response it can't save, %s refresh", async (_label, refresh) => {
      // A directory where the file should go: the temporary file is written, the rename fails.
      await mkdir(todaysTeams(), { recursive: true });
      const fetch = fakeApi();
      const warn = vi.fn();
      const cbbd = await reservedTeams(fetch, { refresh, warn });

      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);
      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 0 });
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

      expect(dataUrls(fetch)).toHaveLength(1);
      expect(await readdir(dirname(todaysTeams()))).toEqual(["teams-season=2027.json"]);
      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("teams-season=2027.json"));
    });

    it.each([
      ["half-written", '{"truncated'],
      ["schema-invalid", '[{"id":1}]'],
    ])("treats a %s file as a miss and replaces it", async (_label, content) => {
      await writeCache(todaysTeams(), content);
      const cbbd = client(fakeApi());

      await expect(cbbd.reserve([TEAMS_2027])).resolves.toMatchObject({ uncached: 1 });
      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

      expect(JSON.parse(await readFile(todaysTeams(), "utf8"))).toEqual(teamsFixture);
    });
  });

  describe("failures", () => {
    const unavailable = () => json({ message: "Service down" }, 503);
    const offline = (): Response => {
      throw new TypeError("fetch failed");
    };

    it.each([
      ["5xx", unavailable],
      ["network errors", offline],
    ])("retries %s after 1 s and 4 s", async (_label, failure) => {
      const fetch = fakeApi({ queue: [failure, failure] });
      const cbbd = await reservedTeams(fetch);

      await expect(cbbd.teams(2027)).resolves.toEqual(teamsFixture);

      expect(sleeps).toEqual([1000, 4000]);
      expect(cbbd.billableCalls()).toBe(3);
    });

    it.each([
      ["5xx", unavailable, 503, "Failed to fetch CBBD teams (503): Service down"],
      ["network errors", offline, null, "Failed to fetch CBBD teams (network): fetch failed"],
    ])("gives up on %s after 3 attempts", async (_label, failure, status, message) => {
      const fetch = fakeApi({ queue: [failure, failure, failure] });
      const cbbd = await reservedTeams(fetch);

      const error = await rejection(cbbd.teams(2027));

      expect(error.status).toBe(status);
      expect(error.message).toBe(message);
      expect(dataUrls(fetch)).toHaveLength(3);
      expect(sleeps).toEqual([1000, 4000]);
    });

    it("gives up on a server that never answers, with a fresh time limit for each attempt", async () => {
      const signals: (AbortSignal | null | undefined)[] = [];
      const hanging = vi.fn(
        (_input: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            signals.push(signal);
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      );

      const error = await rejection(client(hanging, { timeoutMs: 20 }).info());

      expect(error.message).toMatch(/^Failed to fetch CBBD info \(network\): .*timeout/);
      expect(new Set(signals).size).toBe(3);
    });

    it("limits every request by default", async () => {
      const fetch = fakeApi();

      await client(fetch).info();

      expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it("does not retry a 429 and says when the limit resets", async () => {
      const fetch = fakeApi({ queue: [() => json({ message: "Monthly limit" }, 429)] });
      const cbbd = await reservedTeams(fetch);

      const error = await rejection(cbbd.teams(2027));

      expect(error.status).toBe(429);
      expect(error.message).toContain("Monthly limit");
      expect(error.message).toContain("2027-01-01T00:00:00.000Z");
      expect(dataUrls(fetch)).toHaveLength(1);
      expect(sleeps).toEqual([]);
    });

    it("still reports the 429 when /info fails too", async () => {
      let infoCalls = 0;
      const fetch = fakeApi({
        queue: [() => json({ message: "Monthly limit" }, 429)],
        info: () => (infoCalls++ === 0 ? json(infoFixture) : json({ message: "Slow down" }, 429)),
      });
      const cbbd = await reservedTeams(fetch);

      const error = await rejection(cbbd.teams(2027));

      expect(error.status).toBe(429);
      expect(error.message).toBe(
        "Failed to fetch CBBD teams (429): Monthly limit. Reset time unknown (/info failed)",
      );
      expect(infoCalls).toBe(2);
    });

    it("does not retry a 401 and says the key was rejected", async () => {
      const fetch = fakeApi({ info: () => json({ message: "Unauthorized" }, 401) });

      const error = await rejection(client(fetch).reserve([TEAMS_2027]));

      expect(error.status).toBe(401);
      expect(error.message).toBe("Failed to fetch CBBD info (401): CBBD_API_KEY rejected");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(sleeps).toEqual([]);
    });

    it("does not retry another 4xx, and uses the status text without a JSON body", async () => {
      const fetch = fakeApi({
        queue: [() => new Response("<html>", { status: 404, statusText: "Not Found" })],
      });
      const cbbd = await reservedTeams(fetch);

      await expect(cbbd.teams(2027)).rejects.toThrow("Failed to fetch CBBD teams (404): Not Found");
      expect(dataUrls(fetch)).toHaveLength(1);
    });

    it.each([
      ["the wrong shape", () => json([{ ...teamsFixture[0], school: 7 }]), "0.school"],
      ["not JSON", () => new Response("<html>"), "not JSON"],
    ])("rejects a 200 that is %s and caches nothing", async (_label, reply, detail) => {
      const fetch = fakeApi({ queue: [reply] });
      const cbbd = await reservedTeams(fetch);

      const error = await rejection(cbbd.teams(2027));

      expect(error.message).toContain("Failed to fetch CBBD teams (200)");
      expect(error.message).toContain(detail);
      expect(await readdir(cacheDir)).toEqual([]);
      expect(dataUrls(fetch)).toHaveLength(1);
    });

    it("never repeats the key in an error", async () => {
      const fetch = vi.fn(async () => {
        throw new TypeError('Headers.append: "Bearer test-key" is an invalid header value.');
      });

      const error = await rejection(client(fetch).info());

      expect(error.message).not.toContain("test-key");
      expect(error.message).toContain("[redacted]");
    });

    it.each([400, 429, 503])("never repeats a key the server echoes in a %i", async (status) => {
      const echo = () => json({ message: "Bad key test-key" }, status);
      const cbbd = await reservedTeams(fakeApi({ queue: [echo, echo, echo] }));

      const error = await rejection(cbbd.teams(2027));

      expect(error.message).not.toContain("test-key");
      expect(error.message).toContain("Bad key [redacted]");
    });
  });
});
