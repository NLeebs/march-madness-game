// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { loadScoringRules } from "@/pipeline/load";

it("has the text of stats.add_current_year(), which creates seasons too until it is retired", () => {
  const { description, version } = loadScoringRules();
  const migration = readFileSync("supabase/migrations/20261109211343_add_current_year.sql", "utf8");

  expect(description).not.toBe("");
  expect(migration).toContain(`'${description}'`);
  expect(migration).toContain(`'${version}'`);
});
