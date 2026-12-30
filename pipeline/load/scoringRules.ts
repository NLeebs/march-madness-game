import { z } from "zod";
import type { ScoringRules } from "@/models/teamRegistry";
import { loadConfigFile } from "@/pipeline/registry/configFile";

// Relative to the repo root, where npm runs scripts.
const SCORING_RULES_PATH = "pipeline/config/scoring-rules.json";

const scoringRulesSchema = z.strictObject({ description: z.string(), version: z.string() });

/** The scoring rules every new season gets. */
export function loadScoringRules(path: string = SCORING_RULES_PATH): ScoringRules {
  return loadConfigFile(path, "scoring rules file", (json) => scoringRulesSchema.parse(json));
}
