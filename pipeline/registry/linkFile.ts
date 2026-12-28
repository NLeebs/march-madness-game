import { readFileSync } from "node:fs";
import { z } from "zod";
import { RegistryError } from "./link";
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
  const text = readFileSync(path, "utf8");
  try {
    return parseLinkFile(JSON.parse(text));
  } catch (error) {
    throw new RegistryError(`${path} is not a valid link file: ${reasonOf(error)}`);
  }
}

function reasonOf(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.map(({ path, message }) => [path.join("."), message].filter(Boolean).join(": ")).join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}
