import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { loadConfigFile } from "./configFile";
import type { LogoFile } from "./types";

// Relative to the repo root, where npm runs scripts.
const LOGO_FILE_PATH = "pipeline/config/logos.json";
const PLACEHOLDER_PATH = "pipeline/config/placeholder-logo.png";
const PUBLIC_DIR = "public";

const logoFileSchema = z.record(
  z.string(),
  z.string().regex(/^\/team-logos\/.+\.png$/, "expected a path like /team-logos/<name>.png"),
);

export function loadLogoFile(path: string = LOGO_FILE_PATH): LogoFile {
  return loadConfigFile(path, "logo file", (json) => logoFileSchema.parse(json));
}

/** The paths whose image is still the placeholder. Judged by content: replacing the file is enough. */
export function placeholderLogos(logoFile: LogoFile, publicDir: string = PUBLIC_DIR): Set<string> {
  const placeholder = readFileSync(PLACEHOLDER_PATH);
  return new Set(Object.values(logoFile).filter((path) => readFileSync(join(publicDir, path)).equals(placeholder)));
}
