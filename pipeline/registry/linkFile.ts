import { z } from "zod";
import { loadConfigFile } from "./configFile";
import type { LinkFile } from "./types";

// Relative to the repo root, where npm runs scripts.
const LINK_FILE_PATH = "pipeline/config/cbbd-links.json";

const linkFileSchema = z.strictObject({
  conferences: z.record(z.string(), z.number().int().positive()),
  programs: z.record(z.string(), z.string().min(1)),
});

export function parseLinkFile(json: unknown): LinkFile {
  return linkFileSchema.parse(json);
}

export function loadLinkFile(path: string = LINK_FILE_PATH): LinkFile {
  return loadConfigFile(path, "link file", parseLinkFile);
}
