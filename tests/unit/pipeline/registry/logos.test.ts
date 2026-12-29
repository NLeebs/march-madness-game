// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLogoFile, placeholderLogos, RegistryError } from "@/pipeline/registry";
import { buildRegistryPrograms } from "@/tests/factories";

const NEW_PROGRAMS = ["le-moyne", "new-haven", "west-florida"];

describe("the checked-in logo file", () => {
  const logos = loadLogoFile();

  it("has every program of 2026 and the three new ones, sorted", () => {
    const expected = [...buildRegistryPrograms().map((program) => program.slug), ...NEW_PROGRAMS];

    expect(expected).toHaveLength(366);
    expect(Object.keys(logos).sort()).toEqual(expected.sort());
    expect(Object.keys(logos)).toEqual(Object.keys(logos).sort());
  });

  it("points at files that exist, in the same letter case", () => {
    // From a listing, because Windows finds a file whatever the case and the deployed site doesn't.
    const files = new Set(
      readdirSync("public/team-logos", { recursive: true }).map(
        (file) => `/team-logos/${String(file).replaceAll("\\", "/")}`,
      ),
    );

    expect(Object.values(logos).filter((path) => !files.has(path))).toEqual([]);
  });

  it("gives the new programs their own path", () => {
    for (const slug of NEW_PROGRAMS) expect(logos[slug]).toBe(`/team-logos/${slug}.png`);
  });
});

describe("with files of its own", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "logos-"));
    mkdirSync(join(dir, "team-logos"));
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("knows a placeholder by its content, so replacing the file is enough", () => {
    copyFileSync("pipeline/config/placeholder-logo.png", join(dir, "team-logos/new.png"));
    copyFileSync("pipeline/config/placeholder-logo.png", join(dir, "team-logos/replaced.png"));
    const logos = { new: "/team-logos/new.png", replaced: "/team-logos/replaced.png" };
    expect(placeholderLogos(logos, dir)).toEqual(new Set(Object.values(logos)));

    const changed = readFileSync("pipeline/config/placeholder-logo.png");
    changed[changed.length - 1] ^= 1;
    writeFileSync(join(dir, "team-logos/replaced.png"), changed);

    expect(placeholderLogos(logos, dir)).toEqual(new Set(["/team-logos/new.png"]));
  });

  it.each([
    ["a path outside team-logos", '{"iowa": "/logos/iowa.png"}'],
    ["another file type", '{"iowa": "/team-logos/iowa.svg"}'],
    ["a list", '["/team-logos/iowa.png"]'],
  ])("rejects %s, naming the file", (_case, text) => {
    const file = join(dir, "logos.json");
    writeFileSync(file, text);

    expect(() => loadLogoFile(file)).toThrow(RegistryError);
    expect(() => loadLogoFile(file)).toThrow(/logos\.json/);
  });
});
