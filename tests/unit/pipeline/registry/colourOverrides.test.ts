import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { loadColourOverrides } from "@/pipeline/registry/colourOverrides";
import { RegistryError } from "@/pipeline/registry/link";
import { buildRegistryPrograms } from "@/tests/factories";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, readFileSync: vi.fn(fs.readFileSync) };
});

describe("loadColourOverrides", () => {
  it("keeps North Texas and Charlotte green, and gives Le Moyne its colours", () => {
    const overrides = loadColourOverrides();
    const slugs = buildRegistryPrograms().map((program) => program.slug);

    expect(overrides).toEqual({
      charlotte: { primary: "#005035", secondary: "#a49665" },
      // PMS 349 and 872: CBBD has no colours for it.
      "le-moyne": { primary: "#046a38", secondary: "#85714d" },
      "north-texas": { primary: "#00853e", secondary: "#ffffff" },
    });
    expect(Object.keys(overrides).filter((slug) => !slugs.includes(slug))).toEqual(["le-moyne"]);
  });

  it.each([
    ["bad JSON", "{"],
    ["upper-case hex", '{"iowa": {"primary": "#FCD116", "secondary": "#000000"}}'],
    ["a missing colour", '{"iowa": {"primary": "#fcd116"}}'],
    ["an unknown key", '{"iowa": {"primary": "#fcd116", "secondary": "#000000", "logo": "x"}}'],
  ])("rejects %s, naming the file", (_case, text) => {
    vi.mocked(readFileSync).mockReturnValueOnce(text);
    const load = () => loadColourOverrides("some/colours.json");

    expect(load).toThrow(/some\/colours\.json/);
    vi.mocked(readFileSync).mockReturnValueOnce(text);
    expect(load).toThrow(RegistryError);
  });
});
