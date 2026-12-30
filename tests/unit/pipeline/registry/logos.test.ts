// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLogoSlugs, logoPath } from "@/pipeline/registry";

it("a logo's path is its school's slug", () => {
  expect(logoPath("san-jos-state")).toBe("/team-logos/san-jos-state.png");
});

describe("loadLogoSlugs", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "logos-"));
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("has the slug of every .png directly in the folder, in its exact letter case", () => {
    mkdirSync(join(dir, "acc"));
    // Windows would open Le-Moyne.png as le-moyne.png; the deployed site doesn't.
    for (const file of ["iowa.png", "Le-Moyne.png", "duke.svg", "acc/DukeLogo.png"]) writeFileSync(join(dir, file), "");

    const slugs = loadLogoSlugs(dir);

    expect(slugs.has("iowa")).toBe(true);
    expect(["le-moyne", "duke", "DukeLogo", "acc"].filter((slug) => slugs.has(slug))).toEqual([]);
  });

  it("reads the site's own folder by default", () => {
    expect(loadLogoSlugs().has("duke")).toBe(true);
  });
});
