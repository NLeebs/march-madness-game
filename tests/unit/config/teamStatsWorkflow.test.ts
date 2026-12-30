// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { WORKFLOW_FILE } from "@/pipeline/sources/github";
import { MONITOR_CRON } from "@/pipeline/sources/sentry";

const PATH = `.github/workflows/${WORKFLOW_FILE}`;

// The command re-enables this file by name, and tells Sentry when it should run.
describe("the team stats workflow", () => {
  let text = "";
  beforeAll(() => {
    if (existsSync(PATH)) text = readFileSync(PATH, "utf8");
  });

  it("is where the command expects it, on the schedule Sentry watches", () => {
    expect(text).not.toBe("");
    expect([...text.matchAll(/cron: "(.+)"/g)].map(([, cron]) => cron)).toEqual([MONITOR_CRON]);
  });

  it.each(["CBBD_API_KEY", "SUPABASE_SERVICE_ROLE_KEY"])("gives %s only to the step after npm ci", (secret) => {
    const places = [...text.matchAll(new RegExp(`secrets\\.${secret}\\b`, "g"))].map(({ index }) => index);
    expect(places).toHaveLength(1);
    expect(places[0]).toBeGreaterThan(text.indexOf("npm ci"));
  });

  it("leaves no GitHub token behind in the checkout, where npm ci's scripts could read it", () => {
    expect(text).toMatch(/uses: actions\/checkout@v4\s+with:\s+persist-credentials: false\s/);
  });

  it("never pastes an input into a shell line", () => {
    const lines = text.split(/\r?\n/);
    const indentOf = (line: string) => line.search(/\S/);
    const shell = lines.flatMap((line, index) => {
      if (!/^\s*(- )?run:/.test(line)) return [];
      const rest = lines.slice(index + 1);
      const end = rest.findIndex((next) => next.trim() !== "" && indentOf(next) <= indentOf(line));
      return [line, ...rest.slice(0, end === -1 ? undefined : end)];
    });
    expect(shell.join("\n")).toContain("npm run stats:scheduled");
    expect(shell.join("\n")).not.toMatch(/\$\{\{/);
  });
});
