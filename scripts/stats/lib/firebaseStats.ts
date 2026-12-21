import { z } from "zod";
import type { ConferenceMap, TeamStats } from "@/models/teamData";

const colour = z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "expected #rgb or #rrggbb");
const wholeNumber = z.string().regex(/^\d+$/, "expected a whole number as a string");

/** `TeamStatsSchema` with the formats the Firebase data actually has, and no unknown keys. */
const StrictTeamStatsSchema = z.strictObject({
  name: z.string(),
  logo: z.string(),
  mascot: z.string(),
  possessions: z.string().regex(/^\d+\.\d$/, "expected a string with one decimal"),
  rpi: wholeNumber,
  "schedule-strength": wholeNumber,
  "primary-color": colour,
  "secondary-color": colour.nullable(),
  "stats-offensive": z.strictObject({
    "three-point-percentage": z.number(),
    "two-point-percentage": z.number(),
    "free-throw-percentage": z.number(),
    "two-point-attempt-percentage": z.number(),
    "offensive-rebound-percentage": z.number(),
    "draw-foul-percentage": z.number(),
  }),
  "stats-defense": z.strictObject({
    "defensive-rebound-percentage": z.number(),
    "opp-three-point-percentage": z.number(),
    "opp-two-point-percentage": z.number(),
    "cause-turnover-percentage": z.number(),
    "commit-foul-percentage": z.number(),
  }),
}) satisfies z.ZodType<TeamStats>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.map(String);
  if (issue.code === "unrecognized_keys") path.push(...issue.keys);
  return `${path.join(".") || "(team)"}: ${issue.message}`;
}

/**
 * Validates one Firebase `team-statistics` year document strictly and returns it as a
 * `ConferenceMap`. Throws an Error naming the year, conference, team and field.
 */
export function parseFirebaseYear(doc: unknown, year: number): ConferenceMap {
  if (!isRecord(doc)) throw new Error(`${year}: document is not an object`);
  const result: ConferenceMap = {};
  for (const [conference, teams] of Object.entries(doc)) {
    if (!isRecord(teams)) throw new Error(`${year} / ${conference}: conference is not an object`);
    result[conference] = {};
    for (const [key, raw] of Object.entries(teams)) {
      const parsed = StrictTeamStatsSchema.safeParse(raw);
      if (!parsed.success) {
        const issues = parsed.error.issues.map(describeIssue).join("; ");
        throw new Error(`${year} / ${conference} / ${key} / ${issues}`);
      }
      if (parsed.data.name !== key) {
        throw new Error(`${year} / ${conference} / ${key} / name: "${parsed.data.name}" differs from its key`);
      }
      result[conference][key] = parsed.data;
    }
  }
  return result;
}
