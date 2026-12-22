import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { ConferenceMap } from "@/models/teamData";
import { POWER_CONFERENCE_LIST } from "@/src/constants/CONSTANTS";
import { readAllPages } from "@/infrastructure/db/readAllPages";

/** Conference key -> display name, as the step 1a migration's `set_conference_keys` maps them. */
const CONFERENCE_NAMES: Readonly<Record<string, string>> = {
  acc: "ACC", americaEast: "America East", americanAthletic: "American Athletic", asun: "ASUN",
  atlantic10: "Atlantic 10", big12: "Big 12", bigEast: "Big East", bigSky: "Big Sky",
  bigSouth: "Big South", bigTen: "Big Ten", bigWest: "Big West", caa: "CAA", cusa: "CUSA",
  horizon: "Horizon", ivy: "Ivy League", maac: "MAAC", mac: "MAC", meac: "MEAC",
  missouriValley: "Missouri Valley", mountainWest: "Mountain West", nec: "NEC",
  ohioValley: "Ohio Valley", pac12: "Pac 12", patriot: "Patriot", sec: "SEC", southern: "Southern",
  southland: "Southland", summit: "Summit League", sunBelt: "Sun Belt", swac: "SWAC", wac: "WAC",
  wcc: "WCC",
};

/** `stats.add_current_year()`'s scoring rules text. */
const SCORING_RULES_DESCRIPTION =
  "This bracket is calculated based off of a 64 team bracket with four playin games. Players are awared points for each correct guess of a team reaching the next round. An increasing number of points is rewarded as the rounds progress. Correct picks for the first round are awarded 10pts. 20pts for the second round. 40pts for the sweet sixteen. 80pts for the elite eight. 160pts for the final four. 320pts for the finals.";

function check(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`seed-local: ${what} failed: ${error.message}`);
}

/**
 * Creates, if missing, what a reset local database lacks for the backfill: years, their
 * scoring rules, the 32 conferences and one team per Firebase team; then links programs.
 * Local only (the caller enforces --local).
 */
export async function seedLocal(
  client: SupabaseClient<Database>,
  firebaseYears: Map<number, ConferenceMap>,
): Promise<{ teamsInserted: number }> {
  const years = [...firebaseYears.keys()];
  check(
    (await client.from("years").upsert(years.map((year) => ({ year })), { onConflict: "year", ignoreDuplicates: true }))
      .error,
    "years",
  );
  const { data: yearRows, error: yearError } = await client.from("years").select("id, year").in("year", years);
  check(yearError, "read years");
  const yearIds = new Map((yearRows ?? []).map((y) => [y.year, y.id]));
  check(
    (
      await client.from("tournament_scoring_rules").upsert(
        [...yearIds.values()].map((year_id) => ({ year_id, description: SCORING_RULES_DESCRIPTION, version: "1.0.0" })),
        { onConflict: "year_id", ignoreDuplicates: true },
      )
    ).error,
    "scoring rules",
  );

  const keys = new Set([...firebaseYears.values()].flatMap((map) => Object.keys(map)));
  const unknown = [...keys].filter((key) => !CONFERENCE_NAMES[key]);
  if (unknown.length) throw new Error(`seed-local: unknown conference keys ${unknown.join(", ")}`);
  check(
    (
      await client.from("conferences").upsert(
        Object.entries(CONFERENCE_NAMES).map(([key, conference]) => ({
          key,
          conference,
          is_power_conference: POWER_CONFERENCE_LIST.includes(key),
        })),
        { onConflict: "key", ignoreDuplicates: true },
      )
    ).error,
    "conferences",
  );
  const { data: conferenceRows, error: conferenceError } = await client.from("conferences").select("id, key");
  check(conferenceError, "read conferences");
  const conferenceIds = new Map((conferenceRows ?? []).map((c) => [c.key, c.id]));

  let teamsInserted = 0;
  for (const [year, map] of firebaseYears) {
    const yearId = yearIds.get(year);
    if (!yearId) throw new Error(`seed-local: year ${year} was not created`);
    const existing = await readAllPages((from, to) =>
      client.from("teams").select("name, conference_id").eq("year_id", yearId).order("id").range(from, to),
    );
    const present = new Set(existing.map((t) => `${t.conference_id}/${t.name}`));
    const rows = Object.entries(map).flatMap(([key, teams]) =>
      Object.values(teams)
        .map((team) => ({
          name: team.name,
          year_id: yearId,
          conference_id: conferenceIds.get(key) ?? null,
          team_logo: team.logo,
        }))
        .filter((row) => !present.has(`${row.conference_id}/${row.name}`)),
    );
    for (let i = 0; i < rows.length; i += 500) {
      check((await client.from("teams").insert(rows.slice(i, i + 500))).error, `teams ${year}`);
    }
    teamsInserted += rows.length;
  }
  check((await client.rpc("link_team_programs")).error, "link_team_programs");
  return { teamsInserted };
}
