import { z } from "zod";
import { loadConfigFile } from "./configFile";
import type { ColourOverrides } from "./types";

// Relative to the repo root, where npm runs scripts.
const COLOUR_OVERRIDES_PATH = "pipeline/config/colour-overrides.json";

const hex = z.string().regex(/^#[0-9a-f]{6}$/, "expected a lower-case #rrggbb colour");
const colourOverridesSchema = z.record(z.string(), z.strictObject({ primary: hex, secondary: hex }));

export function loadColourOverrides(path: string = COLOUR_OVERRIDES_PATH): ColourOverrides {
  return loadConfigFile(path, "colour override file", (json) => colourOverridesSchema.parse(json));
}
