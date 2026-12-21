export interface BackfillOptions {
  local: boolean;
  write: boolean;
  seedLocal: boolean;
  /** null = every Firebase year. */
  years: number[] | null;
  confirmProject: string | null;
}

export interface Target {
  mode: "local" | "hosted";
  url: string;
  serviceKey: string;
  /** The hosted project ref (first label of the URL host); null for local. */
  projectRef: string | null;
}

const USAGE =
  "usage: npm run stats:backfill-firebase -- [--local] [--write] [--seed-local] [--years 2023,2024] [--confirm-project <ref>]";

export function parseArgs(argv: string[]): BackfillOptions {
  const options: BackfillOptions = { local: false, write: false, seedLocal: false, years: null, confirmProject: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--local") options.local = true;
    else if (arg === "--write") options.write = true;
    else if (arg === "--seed-local") options.seedLocal = true;
    else if (arg === "--years") {
      const value = argv[++i];
      if (!value || !/^\d{4}(,\d{4})*$/.test(value)) throw new Error(`--years needs years like 2023,2024\n${USAGE}`);
      options.years = value.split(",").map(Number);
    } else if (arg === "--confirm-project") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`--confirm-project needs a project ref\n${USAGE}`);
      options.confirmProject = value;
    } else throw new Error(`unknown argument ${arg}\n${USAGE}`);
  }
  return options;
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

function isLocalHost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "127.0.0.1" || host === "localhost";
}

/**
 * Picks the Supabase target. `--local` reads only the local stack's own credentials
 * (`localStatus`), never the env, so a local run can't reach the hosted project. Hosted
 * `--write` needs `--confirm-project` equal to the project ref in the URL.
 */
export function resolveTarget(
  options: BackfillOptions,
  env: Record<string, string | undefined>,
  localStatus: () => Record<string, string>,
): Target {
  if (options.seedLocal && !options.local) throw new Error("--seed-local only works with --local");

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
