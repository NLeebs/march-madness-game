import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { readAllPages } from "@/infrastructure/db/readAllPages";
import { isLocalHost, type Target } from "@/pipeline/cli/target";
import { loadConfigFile } from "@/pipeline/registry/configFile";
import type { Database } from "@/types/database";

// Relative to the repo root, where npm runs scripts.
const LOCAL_REFERENCE_PATH = "pipeline/config/local-reference.json";

const localReferenceSchema = z.strictObject({
  conferences: z.array(
    z.strictObject({
      key: z.string(),
      conference: z.string(),
      is_power_conference: z.boolean(),
      conference_logo: z.string(),
    }),
  ),
  /** `points` is null for the round nobody scores in, the champion. */
  rounds: z.array(z.strictObject({ name: z.string(), points: z.number().int().positive().nullable() })),
  scoringRules: z.strictObject({ description: z.string(), version: z.string() }),
  programs: z.array(z.strictObject({ slug: z.string(), name: z.string(), cbbd_team_id: z.number().int() })),
});

/** The rows a fresh local database lacks: public data, copied from the hosted project. */
export type LocalReference = z.infer<typeof localReferenceSchema>;

export function loadLocalReference(path: string = LOCAL_REFERENCE_PATH): LocalReference {
  return loadConfigFile(path, "local reference file", (json) => localReferenceSchema.parse(json));
}

/**
 * Adds what a fresh local stack needs before a season can be planned and played: conferences,
 * programs, rounds with their points, and the season's year and scoring rules. Only absent rows
 * are added; nothing is changed. Refuses anything but a local database.
 */
export async function ensureLocalReference(
  target: Target,
  supabase: SupabaseClient<Database>,
  season: number,
): Promise<void> {
  if (target.mode !== "local" || !isLocalHost(target.url)) {
    throw new Error("the reference rows are only for a local database");
  }
  const reference = loadLocalReference();

  const conferences = await readAllPages((from, to) =>
    supabase.from("conferences").select("key, conference").order("id").range(from, to),
  );
  const newConferences = reference.conferences.filter(
    ({ key, conference }) => !conferences.some((row) => row.key === key || row.conference === conference),
  );
  if (newConferences.length > 0) {
    check("conferences", await supabase.from("conferences").insert(newConferences));
  }

  const programs = await readAllPages((from, to) =>
    supabase.from("programs").select("slug, cbbd_team_id").order("id").range(from, to),
  );
  const slugs = new Set(programs.map((row) => row.slug));
  const cbbdIds = new Set(programs.map((row) => row.cbbd_team_id));
  const newPrograms = reference.programs.filter(
    ({ slug, cbbd_team_id }) => !slugs.has(slug) && !cbbdIds.has(cbbd_team_id),
  );
  if (newPrograms.length > 0) check("programs", await supabase.from("programs").insert(newPrograms));

  await ensureRounds(reference, supabase);
  await ensureYear(reference, supabase, season);
}

async function ensureRounds({ rounds }: LocalReference, supabase: SupabaseClient<Database>): Promise<void> {
  const readRounds = () =>
    readAllPages((from, to) => supabase.from("rounds").select("id, round_name").order("id").range(from, to));
  const stored = new Set((await readRounds()).map((row) => row.round_name));
  const newRounds = rounds.filter(({ name }) => !stored.has(name));
  if (newRounds.length > 0) {
    check("rounds", await supabase.from("rounds").insert(newRounds.map(({ name }) => ({ round_name: name }))));
  }

  const idOf = new Map((await readRounds()).map((row) => [row.round_name, row.id]));
  const scoring = await readAllPages((from, to) =>
    supabase.from("tournament_round_scoring").select("round_id").order("id").range(from, to),
  );
  const scored = new Set(scoring.map((row) => row.round_id));
  const newScoring = rounds.flatMap(({ name, points }) => {
    const roundId = idOf.get(name);
    return points === null || roundId === undefined || scored.has(roundId) ? [] : [{ round_id: roundId, score: points }];
  });
  if (newScoring.length > 0) {
    check("round points", await supabase.from("tournament_round_scoring").insert(newScoring));
  }
}

async function ensureYear(
  { scoringRules }: LocalReference,
  supabase: SupabaseClient<Database>,
  season: number,
): Promise<void> {
  const findYear = async () => {
    const years = await readAllPages((from, to) =>
      supabase.from("years").select("id, year").order("id").range(from, to),
    );
    return years.find((row) => row.year === season);
  };
  if (!(await findYear())) check("years", await supabase.from("years").insert([{ year: season }]));

  const year = await findYear();
  const rules = await readAllPages((from, to) =>
    supabase.from("tournament_scoring_rules").select("year_id").order("id").range(from, to),
  );
  if (year && !rules.some((row) => row.year_id === year.id)) {
    const row = { year_id: year.id, ...scoringRules };
    check("scoring rules", await supabase.from("tournament_scoring_rules").insert([row]));
  }
}

function check(what: string, { error }: { error: { message: string } | null }): void {
  if (error) throw new Error(`Failed to add local ${what}: ${error.message}`);
}
