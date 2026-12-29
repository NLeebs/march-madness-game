// What the commands' `main` functions share: env files, the Supabase target and the CBBD client.
import { execSync } from "node:child_process";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { createCbbdClient, type CbbdClient } from "@/pipeline/sources/cbbd";
import type { Database } from "@/types/database";
import { parseStatusEnv, resolveTarget, type Target, type TargetOptions } from "./target";

const CACHE_DIR = ".cache/cbbd";

export function loadEnv(): void {
  config({ path: ".env", quiet: true });
  config({ path: ".env.local", override: true, quiet: true });
}

/** The local stack's credentials. The command inherits the env, so SUPABASE_WORKDIR picks the stack. */
function localStatus(): Record<string, string> {
  try {
    return parseStatusEnv(
      execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }),
    );
  } catch {
    // resolveTarget then says how to start the stack.
    return {};
  }
}

/** Resolves and prints the target, and opens it with the service role. Call `loadEnv` first. */
export function connect(
  options: TargetOptions,
  print: (text: string) => void,
): { target: Target; supabase: SupabaseClient<Database> } {
  const target = resolveTarget(options, process.env, localStatus);
  print(`target: ${new URL(target.url).host} (${target.mode})\n`);
  const supabase = createClient<Database>(target.url, target.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return { target, supabase };
}

/** The CBBD client on the day's cache. Call `loadEnv` first. */
export function cbbdClient(refresh: boolean): CbbdClient {
  const apiKey = process.env.CBBD_API_KEY;
  if (!apiKey) throw new Error("CBBD_API_KEY is not set (add it to .env.local)");
  return createCbbdClient({ apiKey, cacheDir: CACHE_DIR, refresh, warn: (message) => console.warn(message) });
}

export function failureText(error: unknown): string {
  return `Failed: ${error instanceof Error ? error.message : String(error)}`;
}

/** Runs `main` when `moduleUrl` is the script being run, not when a test imports it. */
export function runAsScript(moduleUrl: string, main: (argv: string[]) => Promise<number>): void {
  // relative() ignores case on Windows.
  if (process.argv[1] && relative(process.argv[1], fileURLToPath(moduleUrl)) === "") {
    void main(process.argv.slice(2)).then((code) => {
      process.exitCode = code;
    });
  }
}
