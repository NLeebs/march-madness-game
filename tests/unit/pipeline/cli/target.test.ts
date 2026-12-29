import { describe, it, expect, vi } from "vitest";
import {
  parseArgs,
  parsePublishArgs,
  parseRefreshArgs,
  parseReportArgs,
  parseScheduledArgs,
  parseStatusEnv,
  resolveTarget,
  type SyncOptions,
} from "@/pipeline/cli/target";

const HOSTED_URL = "https://abcdefghij.supabase.co";
const hostedEnv = { NEXT_PUBLIC_SUPABASE_URL: HOSTED_URL, SUPABASE_SERVICE_ROLE_KEY: "hosted-key" };
const localStatus = () => ({ API_URL: "http://127.0.0.1:54321", SERVICE_ROLE_KEY: "local-key" });

const USAGE =
  "usage: npm run stats:sync-teams -- --season <year> [--local] [--write] [--refresh] [--confirm-project <ref>]";

function options(overrides: Partial<SyncOptions> = {}): SyncOptions {
  return { season: 2027, local: false, write: false, refresh: false, confirmProject: null, ...overrides };
}

describe("parseArgs", () => {
  it("defaults to a hosted dry run that uses the cache", () => {
    expect(parseArgs(["--season", "2027"])).toEqual(options());
  });

  it("reads every flag", () => {
    expect(
      parseArgs(["--local", "--write", "--refresh", "--season", "2026", "--confirm-project", "abc"]),
    ).toEqual({ season: 2026, local: true, write: true, refresh: true, confirmProject: "abc" });
  });

  it("reads a hosted write with its confirmation", () => {
    expect(parseArgs(["--season", "2027", "--write", "--confirm-project", "abc"])).toEqual(
      options({ write: true, confirmProject: "abc" }),
    );
  });

  it("requires --season and shows the usage line", () => {
    expect(() => parseArgs([])).toThrow(USAGE);
    expect(() => parseArgs(["--local", "--write"])).toThrow(USAGE);
  });

  it.each([
    [["--season"]],
    [["--season", "27"]],
    [["--season", "20277"]],
    [["--season", "abcd"]],
    [["--season", "2026,2027"]],
  ])("rejects %j", (argv) => {
    expect(() => parseArgs(argv)).toThrow(/--season needs a 4-digit year/);
  });

  it.each(["--wrte", "--seed-local", "--years"])("rejects the unknown argument %s", (arg) => {
    expect(() => parseArgs(["--season", "2027", arg])).toThrow(`unknown argument ${arg}`);
  });

  it.each([[["--confirm-project"]], [["--confirm-project", "--write"]]])("rejects %j without a ref", (argv) => {
    expect(() => parseArgs(["--season", "2027", ...argv])).toThrow(/--confirm-project needs a project ref/);
  });
});

const SNAPSHOT = "0b7c0f5e-3c1a-4d53-9a58-0f1f2f3f4f5f";

describe("parseRefreshArgs", () => {
  it("defaults to a hosted dry run of the last finished day", () => {
    expect(parseRefreshArgs(["--season", "2027"])).toEqual({
      season: 2027,
      day: null,
      final: false,
      draftOnly: false,
      refresh: false,
      local: false,
      write: false,
      confirmProject: null,
    });
  });

  it.each([
    [["--day", "2027-01-03"], { day: "2027-01-03" }],
    [["--final"], { final: true }],
    [["--draft-only"], { draftOnly: true }],
    [["--refresh"], { refresh: true }],
    [["--local"], { local: true }],
    [["--write", "--confirm-project", "abc"], { write: true, confirmProject: "abc" }],
  ])("reads %j", (flags, expected) => {
    expect(parseRefreshArgs(["--season", "2027", ...flags])).toMatchObject(expected);
  });

  it("refuses --final with --draft-only", () => {
    expect(() => parseRefreshArgs(["--season", "2027", "--final", "--draft-only"])).toThrow(
      /--final and --draft-only.*\nusage: npm run stats:refresh/,
    );
  });

  it.each(["2027-02-30", "2027-1-3", "yesterday"])("refuses the day %s", (day) => {
    expect(() => parseRefreshArgs(["--season", "2027", "--day", day])).toThrow(/--day needs a day like 2027-01-03/);
  });

  it("requires --season", () => {
    expect(() => parseRefreshArgs([])).toThrow(/--season is required\nusage: npm run stats:refresh/);
  });
});

describe("parseReportArgs", () => {
  it("reads a season or a snapshot", () => {
    expect(parseReportArgs(["--season", "2027"])).toEqual({ local: false, season: 2027, snapshot: null });
    expect(parseReportArgs(["--snapshot", SNAPSHOT, "--local"])).toEqual({
      local: true,
      season: null,
      snapshot: SNAPSHOT,
    });
  });

  it.each([[[]], [["--season", "2027", "--snapshot", SNAPSHOT]]])("needs exactly one of them: %j", (argv) => {
    expect(() => parseReportArgs(argv)).toThrow(/--season or --snapshot.*\nusage: npm run stats:report/);
  });
});

describe("parsePublishArgs", () => {
  it("reads every flag", () => {
    expect(parsePublishArgs(["--snapshot", SNAPSHOT])).toEqual({
      snapshot: SNAPSHOT,
      final: false,
      local: false,
      write: false,
      confirmProject: null,
    });
    expect(
      parsePublishArgs(["--snapshot", SNAPSHOT, "--final", "--local", "--write", "--confirm-project", "abc"]),
    ).toEqual({ snapshot: SNAPSHOT, final: true, local: true, write: true, confirmProject: "abc" });
  });

  it("requires a snapshot id that is a uuid", () => {
    expect(() => parsePublishArgs([])).toThrow(/--snapshot is required\nusage: npm run stats:publish/);
    expect(() => parsePublishArgs(["--snapshot", "latest"])).toThrow(/--snapshot needs a snapshot id/);
  });
});

describe("parseScheduledArgs", () => {
  it("defaults to a hosted run that writes nothing", () => {
    expect(parseScheduledArgs([])).toEqual({ release: null, local: false, write: false, confirmProject: null });
  });

  it("reads every flag", () => {
    expect(parseScheduledArgs(["--release", SNAPSHOT, "--write", "--confirm-project", "abc"])).toEqual({
      release: SNAPSHOT,
      local: false,
      write: true,
      confirmProject: "abc",
    });
  });

  it.each([[["--release"]], [["--release", ""]], [["--release", "latest"]]])("needs a uuid to release: %j", (argv) => {
    expect(() => parseScheduledArgs(argv)).toThrow(/--release needs a snapshot id.*\nusage: npm run stats:scheduled/);
  });
});

it.each([
  ["stats:sync-teams", parseArgs, "--day"],
  ["stats:refresh", parseRefreshArgs, "--snapshot"],
  ["stats:report", parseReportArgs, "--write"],
  ["stats:publish", parsePublishArgs, "--season"],
  ["stats:scheduled", parseScheduledArgs, "--local"],
])("%s shows its own usage for a flag it doesn't have", (command, parse, flag) => {
  expect(() => parse([flag])).toThrow(new RegExp(`unknown argument ${flag}\nusage: npm run ${command} `));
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
