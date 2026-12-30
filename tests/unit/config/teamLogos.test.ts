import { readdirSync, readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { buildRegistryPrograms } from "@/tests/factories";

const FOLDER = "public/team-logos";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BYTES = 20_480;
const NEW_PROGRAMS = ["le-moyne", "new-haven", "west-florida"];

const names = readdirSync(FOLDER, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name);

describe("team logo files", () => {
  it("are named like a program slug", () => {
    expect(names.filter((name) => !/^[a-z0-9]+(-[a-z0-9]+)*\.png$/.test(name))).toEqual([]);
  });

  it("exist for every program of 2026 and the three new ones", () => {
    const slugs = [...buildRegistryPrograms().map((program) => program.slug), ...NEW_PROGRAMS];
    expect(slugs).toHaveLength(366);
    expect(slugs.filter((slug) => !names.includes(`${slug}.png`))).toEqual([]);
  });

  it("are 250x250 PNGs under 20 KB, and never the basketball", () => {
    const basketball = readFileSync("public/placeholder-team-logo.png");
    const wrong = names.filter((name) => {
      const file = readFileSync(`${FOLDER}/${name}`);
      return !(
        file.subarray(0, 8).equals(PNG_SIGNATURE) &&
        file.readUInt32BE(16) === 250 &&
        file.readUInt32BE(20) === 250 &&
        file.length < MAX_BYTES &&
        !file.equals(basketball)
      );
    });
    expect(wrong).toEqual([]);
  });
});
