import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { z } from "zod";
import {
  cbbdConferencesSchema,
  cbbdInfoSchema,
  cbbdTeamsSchema,
  type CbbdConference,
  type CbbdInfo,
  type CbbdTeam,
} from "./schemas";

const BASE_URL = "https://api.collegebasketballdata.com";
const RETRY_DELAYS_MS = [1000, 4000];
const DEFAULT_MIN_REMAINING = 200;

export type CbbdRequest = { endpoint: "teams"; season: number } | { endpoint: "conferences" };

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
}

export interface CbbdClient {
  info(): Promise<CbbdInfo>;
  reserve(requests: CbbdRequest[]): Promise<{ uncached: number; remainingCalls: number | null }>;
  teams(season: number): Promise<CbbdTeam[]>;
  conferences(): Promise<CbbdConference[]>;
  billableCalls(): number;
}

/** Identifies a request: its cache file name without ".json". */
function requestKey(request: CbbdRequest): string {
  return [request.endpoint, ...queryOf(request).map(([name, value]) => `${name}=${value}`)].join("-");
}

function queryOf(request: CbbdRequest): [string, string][] {
  return request.endpoint === "teams" ? [["season", String(request.season)]] : [];
}

function requestPath(request: CbbdRequest): string {
  const query = new URLSearchParams(queryOf(request)).toString();
  return query ? `${request.endpoint}?${query}` : request.endpoint;
}

function failure(endpoint: string, status: number | null, reason: string): CbbdError {
  return new CbbdError(`Failed to fetch CBBD ${endpoint} (${status ?? "network"}): ${reason}`, status);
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
    apiKey,
    cacheDir,
    refresh = false,
    fetch: fetchImpl = fetch,
    now = () => new Date(),
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    minRemaining = DEFAULT_MIN_REMAINING,
  } = options;

  const reserved = new Set<string>();
  /** Files this client wrote, which `refresh` must not fetch again. */
  const written = new Set<string>();
  let billable = 0;

  const cacheFile = (request: CbbdRequest) =>
    join(cacheDir, now().toISOString().slice(0, 10), `${requestKey(request)}.json`);

  async function readCache<T>(file: string, schema: z.ZodType<T>): Promise<{ data: T } | null> {
    if (refresh && !written.has(file)) return null;
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      return null;
    }
    const json = parseJson(text);
    const parsed = json && schema.safeParse(json.value);
    return parsed?.success ? { data: parsed.data } : null;
  }

  async function writeCache(file: string, data: unknown): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(data));
    await rename(temporary, file);
    written.add(file);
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
        });
        body = await response.text();
      } catch (caught) {
        response = undefined;
        // fetch can quote a bad header value, key included.
        const message = caught instanceof Error ? caught.message : String(caught);
        networkError = message.replaceAll(apiKey, "[redacted]");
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

  async function cached<T>(request: CbbdRequest, schema: z.ZodType<T>): Promise<T> {
    const file = cacheFile(request);
    const hit = await readCache(file, schema);
    if (hit) return hit.data;

    const { endpoint } = request;
    // One reservation pays for one fetch.
    if (!reserved.delete(requestKey(request))) {
      throw new CbbdError(`Failed to fetch CBBD ${endpoint}: request not reserved`, null);
    }
    const data = parseBody(endpoint, await get(endpoint, requestPath(request), true), schema);
    await writeCache(file, data);
    return data;
  }

  const schemaOf = { teams: cbbdTeamsSchema, conferences: cbbdConferencesSchema };

  return {
    info,
    async reserve(requests) {
      const uncached = new Set<string>();
      for (const request of requests) {
        const schema: z.ZodType<unknown> = schemaOf[request.endpoint];
        if (!(await readCache(cacheFile(request), schema))) uncached.add(requestKey(request));
      }
      const { remainingCalls } = await info();
      // A fully cached run costs nothing, so there is nothing to guard.
      if (uncached.size > 0 && remainingCalls !== null && remainingCalls - uncached.size < minRemaining) {
        throw new CbbdError(
          `CBBD budget guard: ${remainingCalls} calls remaining and this run needs ${uncached.size}, ` +
            `which would leave fewer than ${minRemaining}`,
          null,
        );
      }
      for (const key of uncached) reserved.add(key);
      return { uncached: uncached.size, remainingCalls };
    },
    teams: (season) => cached({ endpoint: "teams", season }, cbbdTeamsSchema),
    conferences: () => cached({ endpoint: "conferences" }, cbbdConferencesSchema),
    billableCalls: () => billable,
  };
}
