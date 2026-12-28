import { readFileSync } from "node:fs";
import { z } from "zod";
import { RegistryError } from "./link";

/** Reads a checked-in JSON file; a RegistryError names the file when it is malformed. */
export function loadConfigFile<T>(path: string, kind: string, parse: (json: unknown) => T): T {
  const text = readFileSync(path, "utf8");
  try {
    return parse(JSON.parse(text));
  } catch (error) {
    throw new RegistryError(`${path} is not a valid ${kind}: ${reasonOf(error)}`);
  }
}

function reasonOf(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.map(({ path, message }) => [path.join("."), message].filter(Boolean).join(": ")).join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}
