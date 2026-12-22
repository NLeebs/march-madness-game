// Team stats pipeline step 1b: copies the Firebase `team-statistics` years into Supabase as
// final published snapshots, fills mascot and colours on `teams`, and checks that Supabase
// rebuilds the same ConferenceMap before publishing. Dry run unless --write.
// Spec: docs/superpowers/specs/2026-12-21-team-stats-step1b-design.md
// Run: npm run stats:backfill-firebase -- [--local] [--write] [--seed-local] [--years 2023,2024] [--confirm-project <ref>]
import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { config } from "dotenv";
import { initializeApp } from "firebase/app";
import { collection, getDocs, getFirestore, terminate } from "firebase/firestore";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { ConferenceMap } from "@/models/teamData";
import { TEAM_SEASON_STATS_SELECT } from "@/models/teamData";
import { mapTeamSeasonStatsToConferenceMap } from "@/application/mappers/mapTeamSeasonStatsToConferenceMap";
import { parseFirebaseYear } from "./lib/firebaseStats";
import { matchTeams, type MatchedTeam, type SupabaseTeam } from "./lib/matchTeams";
import { diffTeamDetails } from "./lib/teamDetails";
import { buildIngestPayload, ingestPayloadProblems, type IngestPayload } from "./lib/snapshotPayload";
import { compareConferenceMaps, type ParityResult } from "./lib/parity";
import { toTeamSeasonStatsRows } from "./lib/inMemoryRows";
import { parseArgs, parseStatusEnv, resolveTarget, type BackfillOptions } from "./lib/target";
import { exitCode, planWrites, planYear, shouldPublish } from "./lib/yearOutcome";
import { readAllPages } from "@/infrastructure/db/readAllPages";
import { seedLocal } from "./lib/seedLocal";

type Client = SupabaseClient<Database>;

function localStatus(): Record<string, string> {
  try {
    return parseStatusEnv(execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return {};
  }
}

async function readFirebase(): Promise<Map<number, unknown>> {
  const app = initializeApp({
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  });
  const db = getFirestore(app);
  try {
    const snapshot = await getDocs(collection(db, "team-statistics"));
    return new Map(snapshot.docs.map((doc) => [Number(doc.id), doc.data()]));
  } finally {
    await terminate(db);
  }
}

function fail(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

async function readTeams(client: Client, yearId: string): Promise<SupabaseTeam[]> {
  return readAllPages((from, to) =>
    client.from("teams").select("*, conferences(key)").eq("year_id", yearId).order("id").range(from, to),
  );
}

async function readSnapshotMap(client: Client, snapshotId: string): Promise<ConferenceMap> {
  const rows = await readAllPages((from, to) =>
    client
      .from("team_season_stats")
      .select(TEAM_SEASON_STATS_SELECT)
      .eq("snapshot_id", snapshotId)
      .order("team_id")
      .range(from, to),
  );
  return mapTeamSeasonStatsToConferenceMap(rows);
}

function matchOrThrow(firebase: ConferenceMap, teams: SupabaseTeam[]): MatchedTeam[] {
  const result = matchTeams(firebase, teams);
  const problems = [
    ...result.onlyInFirebase.map((t) => `only in Firebase: ${t}`),
    ...result.onlyInSupabase.map((t) => `only in Supabase: ${t}`),
    ...result.duplicates.map((t) => `duplicate in Supabase: ${t}`),
  ];
  if (problems.length) throw new Error(`teams do not match one to one:\n  ${problems.join("\n  ")}`);
  return result.matched;
}

function checkPayload(payload: IngestPayload, matched: MatchedTeam[]): void {
  const problems = ingestPayloadProblems(payload, matched);
  if (problems.length) throw new Error(`stats the database would reject:\n  ${problems.join("\n  ")}`);
}

function describeParity(parity: ParityResult): string {
  if (parity.equal) return "parity equal";
  return `parity: ${parity.total} differences\n    ${parity.differences.join("\n    ")}`;
}

async function runYear(client: Client, options: BackfillOptions, year: number, doc: unknown): Promise<boolean> {
  const firebase = parseFirebaseYear(doc, year);
  const { data: yearRow, error: yearError } = await client.from("years").select("id").eq("year", year).maybeSingle();
  fail("read year", yearError);
  if (!yearRow) throw new Error("year not in Supabase (locally: add --seed-local --write)");

  // The final-snapshot check comes first: a final year writes nothing (planWrites).
  const { data: final, error: finalError } = await client
    .from("team_stat_snapshots")
    .select("id")
    .eq("year_id", yearRow.id)
    .eq("is_final", true)
    .maybeSingle();
  fail("read final snapshot", finalError);
  const step = planYear(final !== null);

  let matched = matchOrThrow(firebase, await readTeams(client, yearRow.id));
  // A year that will be ingested is checked against the database's limits first, in a dry
  // run and before any write, so a value the ingest would reject stops the year up front.
  if (!final) checkPayload(buildIngestPayload(year, matched), matched);
  const unlinked = matched.filter((m) => m.team.program_id === null).length;
  let details = diffTeamDetails(matched);
  const writes = planWrites({
    hasFinalSnapshot: final !== null,
    write: options.write,
    unlinked,
    changedTeams: details.length,
  });

  let linked = 0;
  if (writes.linkPrograms) {
    const { data, error } = await client.rpc("link_team_programs");
    fail("link_team_programs", error);
    linked = data ?? 0;
    // Re-read: the details upsert below carries program_id and must not write the old null back.
    matched = matchOrThrow(firebase, await readTeams(client, yearRow.id));
    details = diffTeamDetails(matched);
  }
  const counts = writes.ingest
    ? `${matched.length} matched, ${linked} programs linked (all years), ${details.length} team rows updated`
    : `${matched.length} matched, ${unlinked} programs to link, ${details.length} team rows ${final ? "differ (not written: year is final)" : "to update"}`;

  let parity: ParityResult;
  let snapshot: string;
  if (final) {
    parity = compareConferenceMaps(firebase, await readSnapshotMap(client, final.id));
    snapshot = "already final";
  } else if (!options.write) {
    const payload = buildIngestPayload(year, matched);
    const rows = toTeamSeasonStatsRows(payload, matched, details);
    parity = compareConferenceMaps(firebase, mapTeamSeasonStatsToConferenceMap(rows));
    snapshot = "would ingest";
  } else if (writes.ingest) {
    const payload = buildIngestPayload(year, matched);
    const { data: snapshotId, error } = await client.rpc("ingest_team_stat_snapshot", { payload });
    fail("ingest_team_stat_snapshot", error);
    if (!snapshotId) throw new Error("ingest_team_stat_snapshot returned no id");
    // Teams are written only once the draft exists, so a rejected ingest leaves them untouched.
    // Parity below reads mascot and colours through the join, so they must be written first.
    if (writes.updateTeams) {
      for (let i = 0; i < details.length; i += 500) {
        fail("update teams", (await client.from("teams").upsert(details.slice(i, i + 500), { onConflict: "id" })).error);
      }
    }
    parity = compareConferenceMaps(firebase, await readSnapshotMap(client, snapshotId));
    if (shouldPublish(parity, options.write)) {
      const published = await client.rpc("publish_team_stat_snapshot", { p_snapshot_id: snapshotId, p_final: true });
      fail("publish_team_stat_snapshot", published.error);
      snapshot = "ingested + published";
    } else {
      snapshot = "ingested, left as draft (not published)";
    }
  } else {
    throw new Error("unreachable: a writing run with no final snapshot always ingests");
  }
  console.log(`${year} (${step}): ${counts}, snapshot ${snapshot}, ${describeParity(parity)}`);
  return parity.equal;
}

async function main(): Promise<number> {
  config({ path: resolve(process.cwd(), ".env"), quiet: true });
  config({ path: resolve(process.cwd(), ".env.local"), quiet: true });

  const options = parseArgs(process.argv.slice(2));
  const target = resolveTarget(options, process.env, localStatus);
  console.log(`target: ${new URL(target.url).host} (${target.mode}), ${options.write ? "write" : "dry run"}`);

  const client: Client = createClient<Database>(target.url, target.serviceKey, { auth: { persistSession: false } });
  const docs = await readFirebase();
  const years = (options.years ?? [...docs.keys()]).sort((a, b) => a - b);

  if (options.seedLocal) {
    if (options.write) {
      const parsed = new Map(years.map((year) => [year, parseFirebaseYear(docs.get(year), year)]));
      const { teamsInserted } = await seedLocal(client, parsed);
      console.log(`seed-local: ${teamsInserted} teams inserted`);
    } else {
      console.log("seed-local: skipped in a dry run (add --write)");
    }
  }

  const results: { year: number; ok: boolean }[] = [];
  for (const year of years) {
    try {
      if (!docs.has(year)) throw new Error("no Firebase document");
      results.push({ year, ok: await runYear(client, options, year, docs.get(year)) });
    } catch (e) {
      console.log(`${year}: failed: ${e instanceof Error ? e.message : String(e)}`);
      results.push({ year, ok: false });
    }
  }
  const failed = results.filter((r) => !r.ok).map((r) => r.year);
  console.log(failed.length || results.length === 0 ? `failed: ${failed.join(", ") || "no years"}` : "ok");
  return exitCode(results);
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
