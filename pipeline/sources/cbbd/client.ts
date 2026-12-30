import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { z } from "zod";
import {
  cbbdConferencesSchema,
  cbbdGamesSchema,
  cbbdInfoSchema,
  cbbdTeamBoxScoresSchema,
  cbbdTeamsSchema,
  type CbbdConference,
  type CbbdGame,
  type CbbdInfo,
  type CbbdTeam,
  type CbbdTeamBoxScore,
} from "./schemas";

const BASE_URL = "https://api.collegebasketballdata.com";
const RETRY_DELAYS_MS = [1000, 4000];
/** Per attempt. Three attempts, twice over, must fit in the scheduled job's 20 minutes with room to report. */
const TIMEOUT_MS = 60_000;
const DEFAULT_MIN_REMAINING = 200;
/** A season takes 3 pages of games and 5 of box scores. */
const MAX_PAGES = 20;
/** CBBD's smallest known page limit. A repeated page this long may hide more rows. */
const FULL_PAGE_ROWS = 1000;

export type CbbdRequest = { endpoint: "teams"; season: number } | { endpoint: "conferences" };

/** One page of a season's list, from `from` (null: the start) to `until`, both inclusive. */
interface PageRequest {
  endpoint: "games" | "games/teams";
  season: number;
  from: string | null;
  until: string;
}

type AnyRequest = CbbdRequest | PageRequest;

export class CbbdError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "CbbdError";
  }
}

export interface CbbdClientOptions {
  apiKey: string;
  cacheDir: string;
  refresh?: boolean;
  fetch?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  minRemaining?: number;
  /** How long one attempt may take, its body included. */
  timeoutMs?: number;
  /** Told about a problem that doesn't stop the run. */
  warn?: (message: string) => void;
}

export interface CbbdClient {
  info(): Promise<CbbdInfo>;
  reserve(requests: CbbdRequest[]): Promise<{ uncached: number; remainingCalls: number | null }>;
  teams(season: number): Promise<CbbdTeam[]>;
  conferences(): Promise<CbbdConference[]>;
  /**
   * Every game of the season starting at or before `until` (ISO timestamp), whatever its status.
   * Reserves its own pages. `until` is part of the cache key: pass a fixed value for the day,
   * not the current time, or a re-run pays again.
   */
  games(season: number, until: string): Promise<CbbdGame[]>;
  /** Both teams' box scores of every game starting at or before `until`. See `games`. */
  teamBoxScores(season: number, until: string): Promise<CbbdTeamBoxScore[]>;
  billableCalls(): number;
}

/** Identifies a request: its cache file name without ".json". */
function requestKey(request: AnyRequest): string {
  const parts = [request.endpoint, ...queryOf(request).map(([name, value]) => `${name}=${value}`)];
  return parts.join("-").replaceAll("/", "-").replaceAll(":", "");
}

function queryOf(request: AnyRequest): [string, string][] {
  if (request.endpoint === "conferences") return [];
  const season: [string, string] = ["season", String(request.season)];
  if (request.endpoint === "teams") return [season];
  const from: [string, string][] = request.from === null ? [] : [["startDateRange", request.from]];
  return [season, ...from, ["endDateRange", request.until]];
}

function requestPath(request: AnyRequest): string {
  const query = new URLSearchParams(queryOf(request)).toString();
  return query ? `${request.endpoint}?${query}` : request.endpoint;
}

function parseJson(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

function errorReason(body: string, statusText: string): string {
  const value = parseJson(body)?.value;
  return typeof value === "object" && value !== null && "message" in value && typeof value.message === "string"
    ? value.message
    : statusText;
}

export function createCbbdClient(options: CbbdClientOptions): CbbdClient {
  const {
    cacheDir,
    refresh = false,
    fetch: fetchImpl = fetch,
    now = () => new Date(),
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    minRemaining = DEFAULT_MIN_REMAINING,
    timeoutMs = TIMEOUT_MS,
    warn = () => {},
  } = options;
  const apiKey = options.apiKey.trim();
  if (!apiKey) throw new CbbdError("CBBD_API_KEY is not set", null);

  // One day for the whole run, so that crossing midnight UTC doesn't lose its files.
  const cacheDay = now().toISOString().slice(0, 10);
  const reserved = new Set<string>();
  /** What this client fetched, by request key: never fetched again, even with `refresh`. */
  const fetched = new Map<string, unknown>();
  let billable = 0;

  /** Every error is built here: a server or fetch message can quote the key. */
  function cbbdError(message: string, status: number | null): CbbdError {
    return new CbbdError(message.replaceAll(apiKey, "[redacted]"), status);
  }

  function failure(endpoint: string, status: number | null, reason: string): CbbdError {
    return cbbdError(`Failed to fetch CBBD ${endpoint} (${status ?? "network"}): ${reason}`, status);
  }

  const cacheFile = (request: AnyRequest) => join(cacheDir, cacheDay, `${requestKey(request)}.json`);

  async function readCache<T>(request: AnyRequest, schema: z.ZodType<T>): Promise<{ data: T } | null> {
    const key = requestKey(request);
    const json = fetched.has(key) ? { value: fetched.get(key) } : await readCacheFile(cacheFile(request));
    const parsed = json && schema.safeParse(json.value);
    return parsed?.success ? { data: parsed.data } : null;
  }

  async function readCacheFile(file: string): Promise<{ value: unknown } | null> {
    if (refresh) return null;
    try {
      return parseJson(await readFile(file, "utf8"));
    } catch {
      return null;
    }
  }

  /** The response is paid for, so failing to save it only warns. */
  async function writeCache(file: string, data: unknown): Promise<void> {
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(temporary, JSON.stringify(data));
      await rename(temporary, file);
    } catch (caught) {
      await rm(temporary, { force: true }).catch(() => {});
      const reason = caught instanceof Error ? caught.message : String(caught);
      warn(`CBBD cache file ${file} not saved, so the next run fetches it again: ${reason}`);
    }
  }

  /** GET with retries on network errors and 5xx. Returns the body of a 2xx response. */
  async function get(endpoint: string, path: string, isBillable: boolean) {
    for (let attempt = 0; ; attempt++) {
      if (isBillable) billable++;
      let response: Response | undefined;
      let body = "";
      let networkError = "";
      try {
        response = await fetchImpl(`${BASE_URL}/${path}`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        body = await response.text();
      } catch (caught) {
        response = undefined;
        networkError = caught instanceof Error ? caught.message : String(caught);
      }

      let error: CbbdError;
      if (!response) {
        error = failure(endpoint, null, networkError);
      } else {
        const { status, statusText } = response;
        if (response.ok) return { status, body };
        if (status === 401) throw failure(endpoint, status, "CBBD_API_KEY rejected");
        const reason = errorReason(body, statusText);
        if (status === 429) throw await limitReached(endpoint, reason);
        error = failure(endpoint, status, reason);
        if (status < 500) throw error;
      }
      if (attempt >= RETRY_DELAYS_MS.length) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  async function limitReached(endpoint: string, reason: string): Promise<CbbdError> {
    let reset = "Reset time unknown (/info failed)";
    // A 429 from /info itself must not look itself up again.
    if (endpoint !== "info") {
      try {
        reset = `Monthly call limit resets at ${(await info()).resetAt}`;
      } catch {
        // Report the 429 without the reset time.
      }
    }
    return failure(endpoint, 429, `${reason}. ${reset}`);
  }

  function parseBody<T>(endpoint: string, response: { status: number; body: string }, schema: z.ZodType<T>): T {
    const json = parseJson(response.body);
    if (!json) throw failure(endpoint, response.status, "invalid response: not JSON");
    const parsed = schema.safeParse(json.value);
    if (parsed.success) return parsed.data;
    const [issue] = parsed.error.issues;
    throw failure(endpoint, response.status, `invalid response: ${issue.path.join(".")}: ${issue.message}`);
  }

  async function info(): Promise<CbbdInfo> {
    return parseBody("info", await get("info", "info", false), cbbdInfoSchema);
  }

  async function cached<T>(request: AnyRequest, schema: z.ZodType<T>): Promise<T> {
    const hit = await readCache(request, schema);
    if (hit) return hit.data;

    const { endpoint } = request;
    const key = requestKey(request);
    // One reservation pays for one fetch.
    if (!reserved.delete(key)) {
      throw cbbdError(`Failed to fetch CBBD ${endpoint}: request not reserved`, null);
    }
    const data = parseBody(endpoint, await get(endpoint, requestPath(request), true), schema);
    fetched.set(key, data);
    await writeCache(cacheFile(request), data);
    return data;
  }

  async function reserve(requests: AnyRequest[]) {
    const uncached = new Set<string>();
    for (const request of requests) {
      const schema: z.ZodType<unknown> = schemaOf[request.endpoint];
      if (!(await readCache(request, schema))) uncached.add(requestKey(request));
    }
    const { remainingCalls } = await info();
    // What was reserved before and not fetched yet is still to be paid for.
    const needed = new Set([...reserved, ...uncached]).size;
    // A fully cached run costs nothing, so there is nothing to guard.
    if (uncached.size > 0 && remainingCalls !== null && remainingCalls - needed < minRemaining) {
      throw cbbdError(
        `CBBD budget guard: ${remainingCalls} calls remaining and this run needs ${needed}, ` +
          `which would leave fewer than ${minRemaining}`,
        null,
      );
    }
    for (const key of uncached) reserved.add(key);
    return { uncached: uncached.size, remainingCalls };
  }

  /**
   * Fetches a list page by page. CBBD cuts a long list without saying so, and its limits differ
   * from its docs, so the only proof of the end is a page that brings nothing new.
   */
  async function allPages<T extends { startDate: string }>(
    list: Omit<PageRequest, "from">,
    schema: z.ZodType<T[]>,
    keyOf: (row: T) => string,
  ): Promise<T[]> {
    const rows = new Map<string, T>();
    let from: string | null = null;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const request: PageRequest = { ...list, from };
      if (!(await readCache(request, schema))) await reserve([request]);
      const batch: T[] = await cached(request, schema);
      const known = rows.size;
      for (const row of batch) {
        if (!rows.has(keyOf(row))) rows.set(keyOf(row), row);
      }
      if (rows.size === known) {
        if (batch.length >= FULL_PAGE_ROWS) {
          throw cbbdError(`Failed to fetch CBBD ${list.endpoint}: can't page past ${from}`, null);
        }
        return [...rows.values()];
      }
      // Inclusive, so rows sharing this start time come again instead of being skipped.
      from = batch[batch.length - 1].startDate;
    }
    throw cbbdError(`Failed to fetch CBBD ${list.endpoint}: more than ${MAX_PAGES} pages`, null);
  }

  const schemaOf = {
    teams: cbbdTeamsSchema,
    conferences: cbbdConferencesSchema,
    games: cbbdGamesSchema,
    "games/teams": cbbdTeamBoxScoresSchema,
  };

  return {
    info,
    reserve,
    teams: (season) => cached({ endpoint: "teams", season }, cbbdTeamsSchema),
    conferences: () => cached({ endpoint: "conferences" }, cbbdConferencesSchema),
    games: (season, until) =>
      allPages({ endpoint: "games", season, until }, cbbdGamesSchema, (game) => String(game.id)),
    teamBoxScores: (season, until) =>
      allPages(
        { endpoint: "games/teams", season, until },
        cbbdTeamBoxScoresSchema,
        (row) => `${row.gameId}/${row.teamId}`,
      ),
    billableCalls: () => billable,
  };
}
