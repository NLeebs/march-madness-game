import { endOfDay } from "./seasonDay";

/** Where a command runs, and whether it may write there. */
export interface TargetOptions {
  local: boolean;
  write: boolean;
  confirmProject: string | null;
}

export interface SyncOptions extends TargetOptions {
  season: number;
  /** Fetch again instead of using the day's cached responses. */
  refresh: boolean;
}

export interface RefreshOptions extends TargetOptions {
  season: number;
  /** The last US day that counts; null for the last one that is over. */
  day: string | null;
  /** Publish the season's last snapshot. */
  final: boolean;
  /** Save the draft and never publish it. */
  draftOnly: boolean;
  refresh: boolean;
}

/** One of the two is set. */
export interface ReportOptions {
  local: boolean;
  season: number | null;
  snapshot: string | null;
}

export interface PublishOptions extends TargetOptions {
  snapshot: string;
  final: boolean;
}

export interface ScheduledOptions extends TargetOptions {
  /** The held draft to publish; null to do what is due. */
  release: string | null;
}

export interface Target {
  mode: "local" | "hosted";
  url: string;
  serviceKey: string;
  /** The hosted project ref (first label of the URL host); null for local. */
  projectRef: string | null;
}

const TARGET_USAGE = "[--local] [--write] [--confirm-project <ref>]";
const USAGE = {
  sync: "usage: npm run stats:sync-teams -- --season <year> [--local] [--write] [--refresh] [--confirm-project <ref>]",
  refresh:
    "usage: npm run stats:refresh -- --season <year> [--day <YYYY-MM-DD>] [--final | --draft-only] [--refresh] " +
    TARGET_USAGE,
  report: "usage: npm run stats:report -- (--season <year> | --snapshot <id>) [--local]",
  scheduled:
    "usage: npm run stats:scheduled -- [--release <snapshot id>] [--write] [--confirm-project <ref>]",
  publish: `usage: npm run stats:publish -- --snapshot <id> [--final] ${TARGET_USAGE}`,
};

function isDay(value: string): boolean {
  try {
    endOfDay(value);
    return true;
  } catch {
    return false;
  }
}

const SNAPSHOT_ID = {
  needs: "a snapshot id (a uuid)",
  accepts: (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value),
};

/** Flags that take a value: what the value must be. */
const VALUE_FLAGS = {
  "--season": { needs: "a 4-digit year", accepts: (value: string) => /^\d{4}$/.test(value) },
  "--confirm-project": { needs: "a project ref", accepts: (value: string) => value !== "" && !value.startsWith("--") },
  "--day": { needs: "a day like 2027-01-03", accepts: isDay },
  "--snapshot": SNAPSHOT_ID,
  "--release": SNAPSHOT_ID,
};

type ValueFlag = keyof typeof VALUE_FLAGS;
type Switch = "--local" | "--write" | "--refresh" | "--final" | "--draft-only";

/** Reads a command's flags; anything else is refused with that command's usage line. */
function readFlags(argv: string[], usage: string, switches: Switch[], valueFlags: ValueFlag[]) {
  const on = new Set<Switch>();
  const values = new Map<ValueFlag, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const flag = switches.find((name) => name === arg);
    const valueFlag = valueFlags.find((name) => name === arg);
    if (flag) {
      on.add(flag);
    } else if (valueFlag) {
      const value = argv[++i];
      const { needs, accepts } = VALUE_FLAGS[valueFlag];
      if (value === undefined || !accepts(value)) throw new Error(`${valueFlag} needs ${needs}\n${usage}`);
      values.set(valueFlag, value);
    } else {
      throw new Error(`unknown argument ${arg}\n${usage}`);
    }
  }
  return {
    has: (name: Switch) => on.has(name),
    value: (name: ValueFlag) => values.get(name) ?? null,
    required(name: ValueFlag): string {
      const value = values.get(name);
      if (value === undefined) throw new Error(`${name} is required\n${usage}`);
      return value;
    },
  };
}

function targetOptions({ has, value }: ReturnType<typeof readFlags>): TargetOptions {
  return { local: has("--local"), write: has("--write"), confirmProject: value("--confirm-project") };
}

/** `stats:sync-teams` */
export function parseArgs(argv: string[]): SyncOptions {
  const flags = readFlags(argv, USAGE.sync, ["--local", "--write", "--refresh"], ["--season", "--confirm-project"]);
  return { season: Number(flags.required("--season")), ...targetOptions(flags), refresh: flags.has("--refresh") };
}

/** `stats:refresh` */
export function parseRefreshArgs(argv: string[]): RefreshOptions {
  const flags = readFlags(
    argv,
    USAGE.refresh,
    ["--local", "--write", "--refresh", "--final", "--draft-only"],
    ["--season", "--day", "--confirm-project"],
  );
  const options = {
    season: Number(flags.required("--season")),
    day: flags.value("--day"),
    final: flags.has("--final"),
    draftOnly: flags.has("--draft-only"),
    refresh: flags.has("--refresh"),
    ...targetOptions(flags),
  };
  if (options.final && options.draftOnly) {
    throw new Error(`--final and --draft-only exclude each other: --final publishes\n${USAGE.refresh}`);
  }
  return options;
}

/** `stats:report` */
export function parseReportArgs(argv: string[]): ReportOptions {
  const flags = readFlags(argv, USAGE.report, ["--local"], ["--season", "--snapshot"]);
  const season = flags.value("--season");
  const snapshot = flags.value("--snapshot");
  if ((season === null) === (snapshot === null)) {
    throw new Error(`give either --season or --snapshot\n${USAGE.report}`);
  }
  return { local: flags.has("--local"), season: season === null ? null : Number(season), snapshot };
}

/** `stats:publish` */
export function parsePublishArgs(argv: string[]): PublishOptions {
  const flags = readFlags(
    argv,
    USAGE.publish,
    ["--local", "--write", "--final"],
    ["--snapshot", "--confirm-project"],
  );
  return { snapshot: flags.required("--snapshot"), final: flags.has("--final"), ...targetOptions(flags) };
}

/** `stats:scheduled`: hosted only, so without `--local`. */
export function parseScheduledArgs(argv: string[]): ScheduledOptions {
  const flags = readFlags(argv, USAGE.scheduled, ["--write"], ["--release", "--confirm-project"]);
  return { release: flags.value("--release"), ...targetOptions(flags) };
}

/** Lines of `npx supabase status -o env` (KEY="value" or KEY=value) as a record. */
export function parseStatusEnv(output: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(?:"(.*)"|(.*))$/.exec(line.trim());
    if (match) result[match[1]] = match[2] ?? match[3];
  }
  return result;
}

export function isLocalHost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "127.0.0.1" || host === "localhost";
}

/**
 * Picks the Supabase target. `--local` reads only the local stack's own credentials
 * (`localStatus`), never the env, so a local run can't reach the hosted project. Hosted
 * `--write` needs `--confirm-project` equal to the project ref in the URL.
 */
export function resolveTarget(
  options: TargetOptions,
  env: Record<string, string | undefined>,
  localStatus: () => Record<string, string>,
): Target {
  if (options.local) {
    const status = localStatus();
    const url = status.API_URL;
    const serviceKey = status.SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      throw new Error("the local stack reports no API_URL / SERVICE_ROLE_KEY: run npx supabase start (not db start)");
    }
    if (!isLocalHost(url)) throw new Error(`--local: ${url} is not local`);
    return { mode: "local", url, serviceKey, projectRef: null };
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("hosted target needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  }
  if (isLocalHost(url)) throw new Error(`${url} is a local URL: use --local for the local stack`);
  const projectRef = new URL(url).hostname.split(".")[0];
  if (options.write && options.confirmProject !== projectRef) {
    throw new Error(
      options.confirmProject === null
        ? `writing to the hosted project needs --confirm-project ${projectRef}`
        : `--confirm-project ${options.confirmProject} does not match the target project ${projectRef}`,
    );
  }
  return { mode: "hosted", url, serviceKey, projectRef };
}
