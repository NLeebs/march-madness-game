# Team stats step 1b (backfill from Firebase) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load the 2023-2026 Firebase team stats into the step 1a Supabase tables as four final published snapshots, fill mascot and colours on `teams`, and prove with a shared reader that Supabase rebuilds the same `ConferenceMap`.

**Architecture:** A pure mapper in `application/mappers/` turns `team_season_stats` rows (with their team and conference) into a `ConferenceMap`; step 1c will reuse it. A `tsx` script (`scripts/stats/backfillFromFirebase.mts`) wires Firebase (read-only) and a service-role Supabase client to small pure modules in `scripts/stats/lib/`, each unit-tested. The script is dry-run by default, has a `--local` target read from `npx supabase status`, and publishes a year only after parity passes on its draft.

**Tech Stack:** TypeScript, zod, supabase-js (service role), firebase/firestore, vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-12-21-team-stats-step1b-design.md` (binding; read it, the plan does not repeat its tables).

## Global Constraints

- Branch `feat/team-stats-step1b`; one PR; the spec and this plan ship in it.
- No `any`, `as any`, `@ts-ignore`; `!` only on values just produced in tests.
- No SQL or migration changes; generated types unchanged.
- Never write to the hosted project except in Task 7, after the owner confirms in the conversation. Hosted `--write` also needs `--confirm-project <ref>`.
- Firebase is only read. Supabase reads of `teams` and `team_season_stats` page in 1,000-row ranges.
- Selection Sundays: 2023-03-12, 2024-03-17, 2025-03-16, 2026-03-15.
- After each task: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`.

## Review Focus

1. **A colour already 6-digit, or an upper/lower-case mix, is never changed** (`#A1b2C3` stays; `#fFf` -> `#ffFFff`); only 3-digit values expand. Pinned in Task 2.
2. **A Supabase numeric that arrives as a string** (`"69.1"`, `"0.341"`) maps to the same `ConferenceMap` values as a number would. Pinned in Task 1.
3. **A re-run on a year that is already final writes nothing** (no team upserts, no ingest, no publish) and still reports parity. Pinned in Task 6 (rehearsal second run) and Task 3 (empty diff).
4. **A parity difference leaves the draft unpublished and the script exits non-zero.** Pinned in Task 4 (comparer reports) and Task 6 (entry exit code when the comparer reports differences - checked by a unit test on the year runner's decision function).
5. **`.env.local` pointing at production never leaks into a `--local` run, and a local URL never runs as "hosted".** Pinned in Task 5.

---

### Task 1: Nullable secondary colour + the shared reader

**Files:**
- Modify: `models/teamData/TeamStats.ts`
- Create: `application/mappers/mapTeamSeasonStatsToConferenceMap.ts`
- Test: `tests/unit/mappers/mapTeamSeasonStatsToConferenceMap.test.ts`, `tests/unit/models/databaseTypes.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const TEAM_SEASON_STATS_SELECT =
    "*, teams(name, team_logo, mascot, primary_color, secondary_color, conferences(key))" as const;
  export type TeamSeasonStatsRow = Tables<"team_season_stats"> & {
    teams:
      | (Pick<Tables<"teams">, "name" | "team_logo" | "mascot" | "primary_color" | "secondary_color"> & {
          conferences: Pick<Tables<"conferences">, "key"> | null;
        })
      | null;
  };
  export function mapTeamSeasonStatsToConferenceMap(rows: TeamSeasonStatsRow[]): ConferenceMap;
  ```
- `TeamStatsSchema["secondary-color"]` becomes `z.string().nullable()`.
- Numbers may be `number | string` at runtime; convert with `Number()`. `possessions` -> `toFixed(1)`; ranks -> `String(Number(x))`.
- Throws `GameDataError` (from `@/src/functions/generic`) with `details` `{ teamId, field }` when `teams` is null, `conferences.key` is null, `team_logo`, `mascot` or `primary_color` is null; and `{ conference, team }` on a duplicate.

- [ ] **Step 1: Write the failing tests**
  - `maps every field of a two-conference fixture` -> exact `ConferenceMap` (`toEqual`) with keys `acc`/`bigTen`, teams by name, all 16 values, the field-name mapping from the spec table.
  - `formats possessions with one decimal` (`69` -> `"69.0"`, `69.1` -> `"69.1"`) and ranks as strings (`178` -> `"178"`).
  - **Review Focus 2:** `accepts numeric strings` (`possessions: "69.1"`, `three_point_pct: "0.341"`, `rpi_rank: "178"` cast through `unknown` in the fixture) -> same map as the number fixture.
  - `keeps a null secondary colour`.
  - `throws GameDataError` for each of: no team, no conference key, no logo, no mascot, no primary colour; and for two rows with the same conference key and name.
  - `databaseTypes.test.ts`: inside a function that is never called, `const q = createSupabaseServiceRoleClient().from("team_season_stats").select(TEAM_SEASON_STATS_SELECT)`; assert `expectTypeOf<QueryData<typeof q>[number]>().toMatchTypeOf<TeamSeasonStatsRow>()` (`QueryData` from `@supabase/supabase-js`). `tsc` checks it.
- [ ] **Step 2: Run** `npx vitest run tests/unit/mappers/mapTeamSeasonStatsToConferenceMap.test.ts` and `npx tsc --noEmit` - Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the schema change and the mapper per Interfaces.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS (existing users of `TeamStats` still type-check).
- [ ] **Step 5: Commit** `feat: add a reader that rebuilds the ConferenceMap from Supabase stats` (include the spec and this plan).

### Task 2: Strict Firebase schema, colour expansion, team matching

**Files:**
- Create: `scripts/stats/lib/firebaseStats.ts`, `scripts/stats/lib/colours.ts`, `scripts/stats/lib/matchTeams.ts`
- Test: `tests/unit/scripts/stats/firebaseStats.test.ts`, `colours.test.ts`, `matchTeams.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // firebaseStats.ts
  export function parseFirebaseYear(doc: unknown, year: number): ConferenceMap; // throws Error naming year / conference / team / field
  // colours.ts
  export function expandHexColour(colour: string | null): string | null;
  export function expandConferenceMapColours(map: ConferenceMap): ConferenceMap; // new object, input untouched
  // matchTeams.ts
  export type SupabaseTeam = Tables<"teams"> & { conferences: { key: string | null } | null };
  export interface MatchedTeam { conferenceKey: string; name: string; team: SupabaseTeam; stats: TeamStats }
  export function matchTeams(firebase: ConferenceMap, teams: SupabaseTeam[]): {
    matched: MatchedTeam[]; onlyInFirebase: string[]; onlyInSupabase: string[]; duplicates: string[];
  }; // list entries are "conferenceKey / name"
  ```
- Strict schema rules (spec section 2 step 1): `rpi`/`schedule-strength` `^\d+$`; `possessions` `^\d+\.\d$`; colours `^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`, secondary may be null; `.strict()` objects (unknown keys rejected); team `name` must equal its key.

- [ ] **Step 1: Write the failing tests**
  - firebaseStats: a valid fixture parses; each rejection - `rpi: "17.5"`, `possessions: "69"`, `possessions: 69.1` (number), `primary-color: "red"`, `primary-color: null`, an extra field, `name` differing from the key - throws with the team and field in the message.
  - colours: **Review Focus 1** - `#fFf` -> `#ffFFff`, `#000` -> `#000000`, `#A1b2C3` unchanged, `null` -> `null`; `expandConferenceMapColours` leaves the input object unchanged.
  - matchTeams: exact match; one team only in Firebase; one only in Supabase; same name under a different conference counts as unmatched on both sides; a duplicate Supabase row listed in `duplicates`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/scripts/stats` - Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: parse Firebase stats strictly and match them to Supabase teams`

### Task 3: Team-details diff and the ingest payload

**Files:**
- Create: `scripts/stats/lib/teamDetails.ts`, `scripts/stats/lib/snapshotPayload.ts`
- Test: `tests/unit/scripts/stats/teamDetails.test.ts`, `snapshotPayload.test.ts`

**Interfaces:**
- Consumes: `MatchedTeam`, `expandHexColour` (Task 2).
- Produces:
  ```ts
  // teamDetails.ts
  export type TeamUpsertRow = Pick<Tables<"teams">,
    "id" | "name" | "year_id" | "conference_id" | "team_logo" | "program_id" | "mascot" | "primary_color" | "secondary_color">;
  export function diffTeamDetails(matched: MatchedTeam[]): TeamUpsertRow[]; // only rows whose mascot/colours change
  // snapshotPayload.ts
  export const SELECTION_SUNDAY: Readonly<Record<number, string>>; // the four dates
  export interface IngestPayload { year: number; source: "teamrankings"; as_of: string; checks: { backfill: "firebase" }; teams: IngestTeam[] }
  export interface IngestTeam { team_id: string; possessions: number; rpi_rank: number; schedule_strength_rank: number;
    three_point_pct: number; two_point_pct: number; free_throw_pct: number; two_point_attempt_pct: number;
    offensive_rebound_pct: number; draw_foul_pct: number; defensive_rebound_pct: number; opp_three_point_pct: number;
    opp_two_point_pct: number; cause_turnover_pct: number; commit_foul_pct: number }
  export function buildIngestPayload(year: number, matched: MatchedTeam[]): IngestPayload; // throws for a year not in SELECTION_SUNDAY
  ```

- [ ] **Step 1: Write the failing tests**
  - teamDetails: a team whose mascot and expanded colours already match -> not in the result (**Review Focus 3**: all-matching input -> `[]`); a changed mascot -> one row carrying the team's other columns unchanged and the new values; a 3-digit colour in Firebase and the expanded value already in Supabase -> unchanged; a null secondary colour stays null.
  - snapshotPayload: builds `as_of` `"2026-03-15"` for 2026; converts `"69.1"` -> `69.1`, `"178"` -> `178`; maps all 11 percentage fields to the right columns (one fixture with 11 distinct values); `team_id` from the matched team; year 2027 throws.
- [ ] **Step 2: Run** `npx vitest run tests/unit/scripts/stats` - Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: build team details and stats snapshots from Firebase data`

### Task 4: Parity comparer and in-memory rows for the dry run

**Files:**
- Create: `scripts/stats/lib/parity.ts`, `scripts/stats/lib/inMemoryRows.ts`
- Test: `tests/unit/scripts/stats/parity.test.ts`, `inMemoryRows.test.ts`

**Interfaces:**
- Consumes: Task 1 mapper and row type, Task 2 `expandConferenceMapColours`, `MatchedTeam`, Task 3 `IngestPayload`, `TeamUpsertRow`.
- Produces:
  ```ts
  // parity.ts
  export interface ParityResult { equal: boolean; total: number; differences: string[] } // at most `limit` strings
  export function compareConferenceMaps(firebase: ConferenceMap, supabase: ConferenceMap, limit?: number): ParityResult; // limit default 20
  // inMemoryRows.ts
  export function toTeamSeasonStatsRows(payload: IngestPayload, matched: MatchedTeam[], details: TeamUpsertRow[]): TeamSeasonStatsRow[];
  ```
- Difference strings: `"<conference> / <team> / <field path>: <firebase> vs <supabase>"`; a whole missing team or conference is one difference (`"... / <team>: missing in supabase"`). Key order is ignored; values compare with `Object.is` for numbers and `===` otherwise. `compareConferenceMaps` expands Firebase colours itself (callers pass the raw document).

- [ ] **Step 1: Write the failing tests**
  - parity: equal maps with different key order -> `equal: true`; a 3-digit Firebase colour vs its 6-digit Supabase value -> equal; one changed percentage -> one difference naming conference, team and `stats-offensive.three-point-percentage`; a missing team and a missing conference each reported once; 25 differences -> `total: 25`, `differences.length === 20`.
  - inMemoryRows (**Review Focus 4**, positive half): for a fixture year, `mapTeamSeasonStatsToConferenceMap(toTeamSeasonStatsRows(payload, matched, details))` compared with the Firebase fixture -> `equal: true`; with one percentage altered in the payload -> `equal: false`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/scripts/stats` - Expected: new tests FAIL.
- [ ] **Step 3: Implement.** `toTeamSeasonStatsRows` takes team fields from `details` when the team is in it, else from `matched[i].team`.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: compare Supabase-built stats with Firebase`

### Task 5: Target and flag rules

**Files:**
- Create: `scripts/stats/lib/target.ts`
- Test: `tests/unit/scripts/stats/target.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface BackfillOptions { local: boolean; write: boolean; seedLocal: boolean; years: number[] | null; confirmProject: string | null }
  export function parseArgs(argv: string[]): BackfillOptions; // throws on an unknown flag or a bad --years value
  export interface Target { mode: "local" | "hosted"; url: string; serviceKey: string; projectRef: string | null }
  export function parseStatusEnv(output: string): Record<string, string>; // KEY="value" or KEY=value lines from `supabase status -o env`
  export function resolveTarget(options: BackfillOptions, env: Record<string, string | undefined>, localStatus: () => Record<string, string>): Target;
  ```
- Rules (each a thrown `Error` with the fix in the message): `--seed-local` without `--local`; `--local` with `API_URL`/`SERVICE_ROLE_KEY` missing ("run npx supabase start") or a non-local host; hosted with a local host; hosted with missing env values; hosted `--write` without `--confirm-project`, or with one that differs from `projectRef` (the first label of the URL host). `localStatus` is only called in `--local` mode.

- [ ] **Step 1: Write the failing tests** - **Review Focus 5**: `--local` ignores `env.NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` and returns the status values; hosted mode with `http://127.0.0.1:54321` throws; plus each rule above; `parseArgs(["--years", "2023,2026"])` -> `[2023, 2026]`; `parseStatusEnv` handles quoted and unquoted values; hosted without `--write` and without `--confirm-project` resolves (dry run allowed); `localStatus` not called in hosted mode.
- [ ] **Step 2: Run** `npx vitest run tests/unit/scripts/stats/target.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: guard the backfill target and flags`

### Task 6: The script, local seeding, rehearsal, docs

**Files:**
- Create: `scripts/stats/backfillFromFirebase.mts`, `scripts/stats/lib/seedLocal.ts`, `scripts/stats/lib/yearOutcome.ts`
- Modify: `package.json` (script `"stats:backfill-firebase": "tsx scripts/stats/backfillFromFirebase.mts"`), `.claude/rules/database.md`
- Test: `tests/unit/scripts/stats/yearOutcome.test.ts`

**Interfaces:**
- Consumes: Tasks 1-5.
- Produces:
  ```ts
  // yearOutcome.ts - the per-year decision, kept pure so the exit code is tested
  export type YearStep = "ingest-and-publish" | "parity-only";
  export function planYear(hasFinalSnapshot: boolean): YearStep;
  export function shouldPublish(parity: ParityResult, write: boolean): boolean; // true only when equal and writing
  export function exitCode(results: { year: number; ok: boolean }[]): 0 | 1;
  // seedLocal.ts
  export async function seedLocal(client: SupabaseClient<Database>, firebaseYears: Map<number, ConferenceMap>): Promise<void>;
  ```
- Entry flow per year exactly as spec section 2 steps 1-7 (dry run per its paragraph). Supabase client: `createClient<Database>(target.url, target.serviceKey, { auth: { persistSession: false } })`. Firebase: `initializeApp` + `getFirestore` + `getDocs(collection(db, "team-statistics"))`, env loaded with `dotenv` from `.env` then `.env.local` (as the old copy script). `localStatus` runs `npx supabase status -o env` with `execFileSync` and `parseStatusEnv`. Pages of 1,000 for `teams` (`select("*, conferences(key)")`, `eq("year_id", ...)`, `order("id")`) and the draft's rows (`select(TEAM_SEASON_STATS_SELECT)`, `eq("snapshot_id", ...)`). Upserts with `upsert(rows, { onConflict: "id" })` in batches of 500. First output line: `target: <host> (<mode>), <dry run | write>`; one line per year; final line `ok` or `failed: <years>`; exit with `exitCode`.
- `seedLocal`: `years` (upsert on `year`), a `tournament_scoring_rules` row per new year (description and version as `stats.add_current_year()`), the 32 conferences (display name -> key from the 1a map, `is_power_conference` = key in `POWER_CONFERENCE_LIST`), then `teams` (name, year, conference, logo) for every Firebase team not already present; then `link_team_programs`.

- [ ] **Step 1: Write the failing tests** for `yearOutcome`: `planYear(true)` -> `"parity-only"`; `shouldPublish` false on unequal parity even with `write`, false when not writing; `exitCode` 1 if any year failed (**Review Focus 4**).
- [ ] **Step 2: Run** them - Expected: FAIL.
- [ ] **Step 3: Implement** `yearOutcome.ts`, `seedLocal.ts`, the entry and the npm script.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` - Expected: PASS.
- [ ] **Step 5: Rehearse locally** (spec section 3): `npx supabase start`; `npx supabase db reset`; `npm run stats:backfill-firebase -- --local --seed-local` (dry run: 1,446 matched, 4 would ingest, parity equal) ; `npm run stats:backfill-firebase -- --local --seed-local --write` - Expected: every year ingested, published, parity equal, exit 0; then `npm run stats:backfill-firebase -- --local --write` - Expected: 0 team rows updated, every year "already final", parity equal, exit 0. Check in SQL: 4 final snapshots, 1,446 stats rows. Also run the hosted dry run (`npm run stats:backfill-firebase`, no flags; reads only) - Expected: 1,446 matched, 0 programs to link, 4 would ingest, parity equal. Save the outputs for the PR.
- [ ] **Step 6:** `.claude/rules/database.md` (Team stats section): the command, `--local` (needs `npx supabase start`), `--seed-local`, dry-run default, hosted `--write` needs `--confirm-project <ref>` and the owner's confirmation. `npx supabase stop` is not run (leave the stack as found) unless it was started by this task - then stop it.
- [ ] **Step 7: Commit** `feat: add the Firebase stats backfill script`

### Task 7: PR, hosted run, docs

- [ ] **Step 1:** `superpowers:verification-before-completion`: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npx supabase test db`, `npm run db:types:check`, `npm run e2e`.
- [ ] **Step 2:** Push, open the PR with the rehearsal and hosted dry-run outputs and the hosted write plan.
- [ ] **Step 3:** When the PR's CI is green, ask the owner to confirm the hosted write in the conversation, naming what it writes (spec section 4). The script needs no migration, so it runs from this branch before merge. Only after the confirmation run `npm run stats:backfill-firebase -- --write --confirm-project <ref>`.
- [ ] **Step 4:** Read-only check through the Supabase MCP: 4 final published snapshots, 1,446 `team_season_stats` rows, no `teams` row with a null mascot or primary colour.
- [ ] **Step 5:** Roadmap step 1b row: done, date, counts. Commit `docs: mark team stats step 1b done` on this PR and push; then hand off to `merge-pr-after-ci` when the owner says to merge.
