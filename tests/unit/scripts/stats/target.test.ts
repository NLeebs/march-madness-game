import { describe, it, expect, vi } from "vitest";
import { parseArgs, parseStatusEnv, resolveTarget, type BackfillOptions } from "@/scripts/stats/lib/target";

const HOSTED_URL = "https://abcdefghij.supabase.co";
const hostedEnv = { NEXT_PUBLIC_SUPABASE_URL: HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: "hosted-key" };
const localStatus = () => ({ API_URL: "http://127.0.0.1:54321", SERVICE_ROLE_KEY: "local-key" });

function options(overrides: Partial<BackfillOptions> = {}): BackfillOptions {
  return { local: false, write: false, seedLocal: false, years: null, confirmProject: null, ...overrides };
}

describe("parseArgs", () => {
  it("defaults to a hosted dry run of every year", () => {
    expect(parseArgs([])).toEqual(options());
  });

  it("reads every flag", () => {
    expect(
      parseArgs(["--local", "--write", "--seed-local", "--years", "2023,2026", "--confirm-project", "abc"]),
    ).toEqual({ local: true, write: true, seedLocal: true, years: [2023, 2026], confirmProject: "abc" });
  });

  it.each([[["--wrte"]], [["--years"]], [["--years", "2023,abc"]], [["--years", "23"]], [["--confirm-project"]]])(
    "rejects %j",
    (argv) => {
      expect(() => parseArgs(argv)).toThrow();
    },
  );
});

describe("parseStatusEnv", () => {
  it("reads quoted and unquoted values and skips other lines", () => {
    const output = 'API_URL="http://127.0.0.1:54321"\nSERVICE_ROLE_KEY=abc.def\nStopped services: [x]\n\n';
    expect(parseStatusEnv(output)).toEqual({ API_URL: "http://127.0.0.1:54321", SERVICE_ROLE_KEY: "abc.def" });
  });
});

describe("resolveTarget", () => {
  it("--local uses the local stack and ignores the hosted values in the env", () => {
    expect(resolveTarget(options({ local: true, write: true }), hostedEnv, localStatus)).toEqual({
      mode: "local",
      url: "http://127.0.0.1:54321",
      serviceKey: "local-key",
      projectRef: null,
    });
  });

  it("--local refuses when the stack has no API URL or key", () => {
    expect(() => resolveTarget(options({ local: true }), hostedEnv, () => ({ DB_URL: "x" }))).toThrow(
      /npx supabase start/,
    );
  });

  it("--local refuses a non-local URL", () => {
    const status = () => ({ API_URL: HOSTED_URL, SERVICE_ROLE_KEY: "k" });
    expect(() => resolveTarget(options({ local: true }), {}, status)).toThrow(/not local/);
  });

  it("refuses --seed-local without --local", () => {
    expect(() => resolveTarget(options({ seedLocal: true }), hostedEnv, localStatus)).toThrow(/--seed-local/);
  });

  it("hosted refuses a local URL", () => {
    const env = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "k" };
    expect(() => resolveTarget(options(), env, localStatus)).toThrow(/--local/);
    const localhost = { ...env, NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" };
    expect(() => resolveTarget(options(), localhost, localStatus)).toThrow(/--local/);
  });

  it("hosted refuses missing env values", () => {
    expect(() => resolveTarget(options(), { NEXT_PUBLIC_SUPABASE_URL: HOSTED_URL }, localStatus)).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
  });

  it("hosted dry run needs no confirmation and never asks the local stack", () => {
    const status = vi.fn(localStatus);
    expect(resolveTarget(options(), hostedEnv, status)).toEqual({
      mode: "hosted",
      url: HOSTED_URL,
      serviceKey: "hosted-key",
      projectRef: "abcdefghij",
    });
    expect(status).not.toHaveBeenCalled();
  });

  it("hosted --write needs --confirm-project", () => {
    expect(() => resolveTarget(options({ write: true }), hostedEnv, localStatus)).toThrow(
      /--confirm-project abcdefghij/,
    );
  });

  it("hosted --write refuses a different project ref", () => {
    expect(() =>
      resolveTarget(options({ write: true, confirmProject: "otherproject" }), hostedEnv, localStatus),
    ).toThrow(/otherproject/);
  });

  it("hosted --write with the matching ref resolves", () => {
    const target = resolveTarget(options({ write: true, confirmProject: "abcdefghij" }), hostedEnv, localStatus);
    expect(target.mode).toBe("hosted");
  });
});
