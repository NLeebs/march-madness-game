# Team stats step 2: CBBD client and team registry - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A typed, budget-guarded CBBD client and `npm run stats:sync-teams -- --season N`, which links our programs and conferences to CBBD ids and, for a season with no published snapshot, writes that season's `teams` rows from CBBD in one transaction, printing a Markdown report.

**Architecture:** The pipeline lives in a new top-level `pipeline/` folder: `sources/cbbd` (HTTP client, zod schemas, daily on-disk cache), `registry` (pure functions that turn CBBD data plus our rows into a payload and a change list), `report` (pure Markdown), `cli` (entry, args, target). Database access reuses the app's repository pattern (`infrastructure/db/TeamRegistryRepository.ts`, service role); all writes go through one new `service_role` function, `public.sync_season_teams(payload jsonb)`. Payload types live in `models/teamRegistry/` so `infrastructure/` never imports `pipeline/`.

**Tech Stack:** TypeScript (strict), zod 4, `@supabase/supabase-js`, `dotenv`, `tsx`, vitest, Postgres/pgTAP (Supabase CLI).

**Spec:** `docs/superpowers/specs/2026-12-22-team-stats-step2-design.md` (read it; "What we reuse" is binding).

## Global Constraints

- Branch `feat/team-stats-step2`. Conventional commits. Never run `vitest -u`. No `any`, `as any`, `@ts-ignore`.
- The app (`app/`, `src/`, `application/`, `infrastructure/`, `store/`) never imports `pipeline/`. `pipeline/` never imports anything that imports `server-only` or Next.
- No hosted writes and no `--write` against hosted in this plan. Hosted read-only dry runs are allowed (they spend at most 2 CBBD calls per season per UTC day). CBBD calls only through the client; tests never call CBBD or a hosted database.
- The CBBD key is `CBBD_API_KEY` (in `.env.local`), sent as `Authorization: Bearer <key>`, base URL `https://api.collegebasketballdata.com`. Never print the key.
- Budget guard: refuse when `remainingCalls - uncachedPlannedCalls < 200`; `remainingCalls: null` passes. `GET /info` costs no calls and is never cached.
- Retry: network errors and 5xx, 3 attempts in all, waits of 1 s then 4 s. No retry on 429 (print `resetAt`) or any other 4xx (401: "CBBD_API_KEY rejected").
- Cache: `.cache/cbbd/<YYYY-MM-DD UTC>/<endpoint>[-<k>=<v>...].json` (query keys sorted), e.g. `.cache/cbbd/2026-12-22/teams-season=2027.json`, `.cache/cbbd/2026-12-22/conferences.json`. Only schema-valid responses are written, atomically (temp file + rename). An unreadable or invalid cache file counts as a miss. `--refresh` ignores today's cache.
- Our year number = CBBD season.
- A season is **frozen** when it has any published snapshot: only conference and program links are written; never `teams`, never `programs.name`, never new programs. Enforced in the script and in `sync_season_teams`.
- Open season `teams` row from CBBD: `name` = `school`; `mascot` = `mascot`; `primary_color` = `#` + lower-case `primaryColor` (3-digit expanded); if every channel of it is above 230 and CBBD has a secondary colour, the two swap; `secondary_color` likewise, null if none; `conference_id` = our conference linked to `conferenceId`; `team_logo` = existing value, else the program's latest logo from an earlier year, else null.
- A null from CBBD never replaces an existing value (`coalesce`). A row CBBD no longer lists is never deleted. A run with nothing to change runs no `teams` statement.
- New programs get `slug = public.program_slug(school)` inside the database. The script only predicts a slug (same rule) to report a clash in a dry run; the database's value is the one stored.
- `sync_season_teams`: `security invoker`, `set search_path = ''`, execute revoked from `public, anon, authenticated`, granted to `service_role`; strict like `ingest_team_stat_snapshot` (unknown keys, wrong types, bad uuids raise `22023`).
- Exit codes: 0 = ran (changes or not), 1 = failed. "Needs attention before a snapshot" items (no logo, no primary colour, no mascot) never fail a sync.
- Fixtures come from files already recorded in `.superpowers/sdd/2026-12-22-team-stats-step2/recorded/` (git-ignored plan workspace; also holds CBBD's OpenAPI spec as `spec.json`): CBBD `teams2026.json`, `teams2027.json`, `conferences.json` (trimmed), and `ours-2026.json` (our 363 hosted 2026 rows: `name, slug, conference` (key), `team_logo, mascot, primary_color, secondary_color`). Never re-record by calling the API or the hosted database.

## Review Focus

- **Quota runs out mid-run (429), or the key is wrong (401):** the run stops with a plain message (`resetAt` for 429) and writes nothing to the database. Test in Task 2 (client) and Task 7 (CLI writes nothing when fetching fails).
- **A crash left a half-written cache file:** the next run treats it as a miss and refetches, it does not crash on bad JSON. Test in Task 2.
- **Same-day re-run after a successful write:** zero billable calls and zero `teams` statements (no stats rebuild queued). Tests in Task 1 (pgTAP no-op) and Task 2 (cache hit costs nothing).
- **Typo in the link file** (unknown slug, school not in CBBD's season, conference key we don't have): the run fails before any write, naming the bad entry. Tests in Task 4.
- **`--write` on a frozen year where CBBD differs from our rows:** only links are written; the report lists the differences as information. Tests in Task 5 (plan) and Task 1 (function refuses team rows for a frozen year).

---

### Task 1: Database: `program_slug`, `sync_season_teams`, pgTAP, types, rules doc

**Files:**
- Create: `supabase/migrations/<timestamp>_team_registry_sync.sql` (`npx supabase migration new team_registry_sync`)
- Create: `supabase/tests/database/30_team_registry_sync.test.sql`
- Modify: `types/database.ts` (regenerated, `npm run db:types`)
- Modify: `.claude/rules/database.md` (the team stats section and the service-role list)

**Interfaces:**
- Produces: `public.program_slug(name text) returns text` (immutable, `trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'))`, execute granted to `service_role` only, revoked from `public, anon, authenticated`).
- Produces: `public.link_team_programs()` re-created (`create or replace`) with identical behavior, using `public.program_slug` in both places it built a slug.
- Produces: `public.sync_season_teams(payload jsonb) returns jsonb` returning `{ "conferences_linked": int, "programs_linked": int, "programs_created": int, "programs_renamed": int, "teams_inserted": int, "teams_updated": int }`.
- Payload (all keys required, arrays may be empty): `{ "year": int, "conference_links": [{ "conference_id": uuid, "cbbd_conference_id": int }], "program_links": [{ "program_id": uuid, "cbbd_team_id": int }], "new_programs": [{ "name": text, "cbbd_team_id": int }], "program_names": [{ "program_id": uuid, "name": text }], "teams": [{ "program_id": uuid } or { "cbbd_team_id": int }, plus "name": text, "mascot": text|null, "primary_color": text|null, "secondary_color": text|null, "conference_id": uuid, "team_logo": text|null] }`. A team entry has exactly one of `program_id` / `cbbd_team_id`; `cbbd_team_id` refers to a program created by `new_programs` in the same payload or already linked.

Order inside the function (one transaction, it's one function call): validate everything first (unknown keys, types, uuids; year exists, else raise `no years row for <year>` with errcode `P0002`; frozen year with non-empty `teams`/`new_programs`/`program_names` -> raise `22023` "year <N> has a published snapshot: only links can be written"); then conference links (only where `cbbd_conference_id is null`; an existing different id raises), program links (same rule), insert new programs (`slug = public.program_slug(name)`; slug or cbbd id clash raises via the unique constraints), rename programs (`is distinct from` only), then teams: resolve each entry's program id, compute which entries insert or change (comparing `coalesce(new, old)` per nullable column), and run the insert/update statements only when that set is non-empty. Upsert `on conflict (program_id, year_id) where program_id is not null`.

- [ ] **Step 1: Write the failing pgTAP test `30_team_registry_sync.test.sql`** using the helpers from `00_helpers.test.sql` (`tests.create_year`, `tests.create_conference`; read `29_team_stats_schema.test.sql` for style). Cases, each one `select` assertion:
  - `program_slug('Texas A&M-Corpus Christi') = 'texas-a-m-corpus-christi'`; `program_slug('San José State') = 'san-jos-state'` (documents today's rule; accented letters drop, as `link_team_programs` already does).
  - anon and authenticated lack execute on `sync_season_teams(jsonb)` and `program_slug(text)`; service_role has it.
  - strictness (`throws_ok ... '22023'`): unknown top-level key; missing `teams`; team with both `program_id` and `cbbd_team_id`; team with neither; non-uuid `conference_id`; `year` not a number.
  - unknown year raises.
  - open year: links a conference and a program; creates a new program with slug from its name and its cbbd id; inserts teams for both (one by `program_id`, one by `cbbd_team_id`); returned counts equal `{1,1,1,0,2,0}`.
  - re-running the identical payload returns all zeros, and `stats.input_changes` gains no row (delete its rows first, as `26_stats_change_tracking.test.sql` does, then count = 0 after).
  - a payload with `mascot: null` for an existing row keeps the old mascot; a changed `primary_color` updates it (`teams_updated = 1`).
  - a link that differs from an existing one raises; a link equal to the existing one is a no-op.
  - frozen year (insert a published snapshot via `ingest_team_stat_snapshot` + `publish_team_stat_snapshot`, as test 29 does): links succeed; a payload with one team raises `22023`.
  - atomicity: a payload with a good conference link and a bad team (unknown `conference_id`) raises, and the conference link is still null afterwards.
  - `link_team_programs()` still returns the same counts test 29 expects (test 29 must pass unchanged).
- [ ] **Step 2: Run it to see it fail:** `npx supabase db start` (or `db reset` if running), `npx supabase test db`. Expected: test 30 fails (function does not exist); 00-29 pass.
- [ ] **Step 3: Write the migration** per the interfaces above.
- [ ] **Step 4: Apply and test:** `npx supabase db reset`, `npx supabase test db`. Expected: all files pass, including 29 unchanged.
- [ ] **Step 5: Regenerate types:** `npm run db:types`, then `npm run db:types:check` (exit 0); `npx tsc --noEmit` passes.
- [ ] **Step 6: Update `.claude/rules/database.md`:** document `program_slug`, `sync_season_teams` (payload, frozen rule, null-keeps, no-op writes nothing, test 30) next to `ingest_team_stat_snapshot`; add `TeamRegistryRepository` (pipeline-only, `sync_season_teams`) to the service-role sentence; change the `link_team_programs` note "Until step 2's team registry, run it after any script inserts `teams` rows" to say the registry creates and links programs itself and `link_team_programs` is kept for hand-inserted rows.
- [ ] **Step 7: Commit** `feat(db): sync_season_teams and program_slug for the team registry`.

---

### Task 2: CBBD client: schemas, retry, budget guard, daily cache, fixtures

**Files:**
- Create: `pipeline/sources/cbbd/schemas.ts`, `pipeline/sources/cbbd/client.ts`, `pipeline/sources/cbbd/index.ts`
- Create: `tests/fixtures/cbbd/teams-2026.json`, `tests/fixtures/cbbd/teams-2027.json`, `tests/fixtures/cbbd/conferences.json`, `tests/fixtures/cbbd/info.json`
- Create: `tests/unit/pipeline/sources/cbbd/client.test.ts`, `tests/unit/pipeline/sources/cbbd/schemas.test.ts`
- Modify: `.gitignore` (add `.cache/`), `CLAUDE.md` (Environment: `CBBD_API_KEY`, pipeline only, never `NEXT_PUBLIC_`, never read by the app)

**Interfaces:**
- Produces (schemas.ts): `cbbdInfoSchema`, `cbbdTeamSchema`, `cbbdTeamsSchema`, `cbbdConferenceSchema`, `cbbdConferencesSchema` (zod; objects are non-strict and keep only the fields below) and types
  `CbbdInfo = { tierName: string; monthlyLimit: number | null; remainingCalls: number | null; usedCalls: number | null; resetAt: string }`,
  `CbbdTeam = { id: number; school: string; mascot: string | null; primaryColor: string | null; secondaryColor: string | null; conferenceId: number | null; conference: string | null }`,
  `CbbdConference = { id: number; name: string; abbreviation: string; shortName: string }`.
- Produces (client.ts):
  ```ts
  type CbbdRequest = { endpoint: "teams"; season: number } | { endpoint: "conferences" };
  class CbbdError extends Error { constructor(message: string, readonly status: number | null) }
  interface CbbdClientOptions { apiKey: string; cacheDir: string; refresh?: boolean; fetch?: typeof fetch; now?: () => Date; sleep?: (ms: number) => Promise<void>; minRemaining?: number /* 200 */ }
  interface CbbdClient {
    info(): Promise<CbbdInfo>;
    reserve(requests: CbbdRequest[]): Promise<{ uncached: number; remainingCalls: number | null }>; // throws CbbdError when the guard refuses
    teams(season: number): Promise<CbbdTeam[]>;
    conferences(): Promise<CbbdConference[]>;
    billableCalls(): number; // uncached GETs made by this client
  }
  function createCbbdClient(options: CbbdClientOptions): CbbdClient;
  ```
  An uncached `teams`/`conferences` call that was not covered by `reserve` throws `CbbdError` ("request not reserved") before any fetch, so no code path can skip the guard.

- [ ] **Step 1: Write the fixtures.** From the recorded files, keep only `id, school, mascot, primaryColor, secondaryColor, conferenceId, conference` per team (all 365 teams of each season), and `id, name, abbreviation, shortName` per conference. `info.json`: `{"patronLevel":0,"resetAt":"2027-01-01T00:00:00.000Z","sharedPool":true,"products":["cfb","cbb"],"tierName":"Free","monthlyLimit":1000,"remainingCalls":1000,"usedCalls":0}`.
- [ ] **Step 2: Write failing tests.** `schemas.test.ts`: each fixture parses; `teams-2027` has 365 teams, 32 distinct `conference` values; a team missing `school` fails with a zod issue naming `school`; extra fields (`logos`, `currentVenue`) are dropped. `client.test.ts` (fake `fetch`, `now` fixed at `2026-12-22T15:00:00Z`, `sleep` recorded, temp dir from `fs.mkdtemp`):
  - sends `Authorization: Bearer test-key` to `https://api.collegebasketballdata.com/teams?season=2027`;
  - `reserve([teams 2027, conferences])` with `remainingCalls: 201` throws `CbbdError` whose message contains `201` and `200`; with `202` it resolves `{ uncached: 2, remainingCalls: 202 }`; `remainingCalls: null` resolves;
  - after one `teams(2027)`, the file `<dir>/2026-12-22/teams-season=2027.json` exists; a second client on the same day, `reserve` reports `uncached: 0` and `teams(2027)` makes no fetch; `billableCalls()` is 1 then 0;
  - `refresh: true` ignores today's file; a file under `2026-12-21/` is not used on the 22nd;
  - a cache file containing `{"truncated` is treated as a miss and replaced;
  - 503, 503, 200 -> resolves, sleeps `[1000, 4000]`; 503 x3 -> throws `CbbdError` with status 503; a thrown `TypeError` (network) retries the same way;
  - 429 -> throws immediately (one fetch), message includes the `resetAt` read from `/info`; 401 -> throws immediately with `CBBD_API_KEY rejected`;
  - a 200 whose body fails the schema throws, names the endpoint, and writes no cache file;
  - `teams(2027)` without `reserve` and without a cache file throws "request not reserved" and makes no fetch; `info()` is never cached and never needs `reserve`.
- [ ] **Step 3: Run:** `npx vitest run tests/unit/pipeline/sources/cbbd` - Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** schemas and client per the interfaces and Global Constraints. Error messages follow the app's style: `Failed to fetch CBBD <endpoint> (<status>): <message from the JSON body or status text>`.
- [ ] **Step 5: Run:** same command - Expected: PASS. Then `npx tsc --noEmit` and `npm run lint` clean.
- [ ] **Step 6: Commit** `feat(pipeline): CBBD client with budget guard, retry and daily cache`.

---

### Task 3: Restore CLI target and colour helpers from step 1b

**Files:**
- Create: `pipeline/cli/target.ts` (from `git show 746cdb6^:scripts/stats/lib/target.ts`), `pipeline/registry/colours.ts` (from `git show 746cdb6^:scripts/stats/lib/colours.ts`, keep only `expandHexColour`)
- Create: `tests/unit/pipeline/cli/target.test.ts` (from `git show 746cdb6^:tests/unit/scripts/stats/target.test.ts`, adapted), `tests/unit/pipeline/registry/colours.test.ts` (from the old `colours.test.ts`, extended)

**Interfaces:**
- Produces (target.ts): `interface SyncOptions { season: number; local: boolean; write: boolean; refresh: boolean; confirmProject: string | null }`; `parseArgs(argv: string[]): SyncOptions` (`--season` required, a 4-digit year; `--seed-local` and `--years` removed; usage line `npm run stats:sync-teams -- --season <year> [--local] [--write] [--refresh] [--confirm-project <ref>]`); `parseStatusEnv` and `resolveTarget(options, env, localStatus): Target` unchanged in behavior (drop the `--seed-local` check); `Target` unchanged.
- Produces (colours.ts): `expandHexColour(colour: string | null): string | null` (unchanged); `toCbbdHex(raw: string | null): string | null` (`null` -> null, else `#` + lower case, 3-digit expanded; anything that is not 3 or 6 hex digits -> null); `isNearWhite(hex: string): boolean` (every channel > 230); `pickTeamColours(primary: string | null, secondary: string | null): { primary: string | null; secondary: string | null; swapped: boolean }` (inputs are raw CBBD values; swaps when the primary is near-white and the secondary is present and not near-white).

- [ ] **Step 1: Write failing tests:** the restored target tests with `--season` cases (missing `--season` throws with the usage line; `--season 27` throws; `--season 2027 --write --confirm-project abc` parses); colours: `toCbbdHex("9D1244") === "#9d1244"`, `toCbbdHex("fff") === "#ffffff"`, `toCbbdHex("zzz") === null`; `pickTeamColours("ffffff", "000000")` -> `{ primary: "#000000", secondary: "#ffffff", swapped: true }`; `pickTeamColours("ffffff", null)` -> `{ primary: "#ffffff", secondary: null, swapped: false }`; `pickTeamColours("ffffff", "f8f8f8")` not swapped; `pickTeamColours(null, "002244")` -> primary null (never promoted).
- [ ] **Step 2: Run:** `npx vitest run tests/unit/pipeline/cli tests/unit/pipeline/registry/colours.test.ts` - Expected: FAIL.
- [ ] **Step 3: Restore and adapt** the two modules.
- [ ] **Step 4: Run** the same command - Expected: PASS.
- [ ] **Step 5: Commit** `refactor(pipeline): restore step 1b target and colour helpers for the registry`.

---

### Task 4: Link file and linking

**Files:**
- Create: `pipeline/config/cbbd-links.json`, `models/teamRegistry/RegistryRows.ts`, `models/teamRegistry/index.ts` (export from `models/index.ts`), `pipeline/registry/types.ts`, `pipeline/registry/linkFile.ts`, `pipeline/registry/link.ts`
- Create: `tests/fixtures/cbbd/ours-2026.json` (copy of the recorded file), `tests/unit/pipeline/registry/link.test.ts`, `tests/unit/pipeline/registry/linkFile.test.ts`, `tests/factories/teamRegistry.factory.ts` (export from `tests/factories/index.ts`; builds programs, conferences and teams from `ours-2026.json`)

**Interfaces:**
- Produces (`models/teamRegistry/RegistryRows.ts`, so `infrastructure/` can use them without importing `pipeline/`; `pipeline/registry/types.ts` re-exports them and adds `LinkFile`), built from generated row types (`Database["public"]["Tables"][...]["Row"]` picks, no hand-written column types):
  `RegistryProgram = Pick<ProgramRow, "id" | "slug" | "name" | "cbbd_team_id">`; `RegistryConference = Pick<ConferenceRow, "id" | "key" | "conference" | "cbbd_conference_id">`; `RegistryTeam = Pick<TeamRow, "id" | "program_id" | "name" | "mascot" | "primary_color" | "secondary_color" | "conference_id" | "team_logo">`; `LinkFile = { conferences: Record<string, number>; programs: Record<string, string> }`.
- Produces (linkFile.ts): `parseLinkFile(json: unknown): LinkFile` (zod, strict: conference values positive ints, program values non-empty strings); `loadLinkFile(path?: string): LinkFile` (defaults to `pipeline/config/cbbd-links.json`).
- Produces (link.ts):
  ```ts
  class RegistryError extends Error {}
  linkConferences(linkFile, conferences: RegistryConference[], cbbdConferences: CbbdConference[], seasonTeams: CbbdTeam[]):
    { links: { conference_id: string; cbbd_conference_id: number }[]; byCbbdId: Map<number, RegistryConference>; renamed: { key: string; ours: string; cbbd: string }[] }
  linkPrograms(linkFile, programs: RegistryProgram[], seasonTeams: CbbdTeam[]):
    { links: { program_id: string; cbbd_team_id: number }[]; byCbbdId: Map<number, RegistryProgram>; unlinked: RegistryProgram[] }
  ```
  `linkConferences` throws `RegistryError` naming the entry when: a link-file key is not one of ours; a link-file id is not in `cbbdConferences`; a season team's `conferenceId` is null or maps to none of ours ("unknown CBBD conference <abbr>: add it to the link file"); an existing `cbbd_conference_id` differs from the link file. `renamed` lists our conference name vs CBBD `shortName` where they differ (report only). `byCbbdId` includes already-linked conferences.
  `linkPrograms`: programs that already have `cbbd_team_id` go straight into `byCbbdId`; a program without one links to the season team whose `school` equals `linkFile.programs[slug] ?? name`; no match -> `unlinked`. Throws `RegistryError` when a link-file slug is not a program, its school is not in `seasonTeams`, or two programs would get the same CBBD id (including one already linked).

- [ ] **Step 1: Write `cbbd-links.json`.** `conferences`: all 32 keys from the hosted `conferences.key` column (acc, americaEast, americanAthletic, asun, atlantic10, big12, bigEast, bigSky, bigSouth, bigTen, bigWest, caa, cusa, horizon, ivy, maac, mac, meac, missouriValley, mountainWest, nec, ohioValley, pac12, patriot, sec, southern, southland, summit, sunBelt, swac, wac, wcc) -> the CBBD `id` from `conferences.json`, matched by abbreviation per the spec's list. `programs`: the 32 pairs from the spec, keyed by each program's real `slug` (read them read-only from hosted `programs`, or derive with the `program_slug` rule from our 2026 names - they are equal, test 29 shows the rule built them).
- [ ] **Step 2: Write failing tests.** `linkFile.test.ts`: the committed file parses, has 32 conference keys and 32 program entries, and every program value is a `school` in `teams-2026.json`, every conference id is in `conferences.json`. `link.test.ts` (factories for rows; CBBD fixtures): with programs/conferences built from our 2026 names (rows from the `ours-2026.json` factory) linking 2026 gives 363 program links, 31 conference links + `pac12` (32), `unlinked` empty; a second call with the links applied gives no new links; each `RegistryError` case above, asserting the message names the bad entry; `renamed` contains `{ key: "wac", cbbd: "UAC" }`.
- [ ] **Step 3: Run:** `npx vitest run tests/unit/pipeline/registry/link.test.ts tests/unit/pipeline/registry/linkFile.test.ts` - Expected: FAIL.
- [ ] **Step 4: Implement** `types.ts`, `linkFile.ts`, `link.ts`.
- [ ] **Step 5: Run** - Expected: PASS.
- [ ] **Step 6: Commit** `feat(pipeline): CBBD link file and program/conference linking`.

---

### Task 5: Season plan (payload and change list)

**Files:**
- Create: `models/teamRegistry/SyncSeasonTeamsPayload.ts` (export from `models/teamRegistry/index.ts`)
- Create: `pipeline/registry/planSeason.ts`, `pipeline/registry/index.ts`
- Create: `tests/unit/pipeline/registry/planSeason.test.ts`

**Interfaces:**
- Produces (models): `SyncSeasonTeamsPayload` (exactly the Task 1 payload shape, TS types), `SyncSeasonTeamsTeam`, `SyncSeasonTeamsResult` (the six counts) and `syncSeasonTeamsResultSchema` (zod).
- Consumes: Task 3 `pickTeamColours`; Task 4 `linkConferences`, `linkPrograms`, types.
- Produces:
  ```ts
  interface SeasonInput {
    season: number; yearExists: boolean; frozen: boolean;
    programs: RegistryProgram[]; conferences: RegistryConference[]; teams: RegistryTeam[]; // teams of this season
    latestLogos: Map<string, string>; // program_id -> latest team_logo before this season
    previousConferences: Map<string, string>; // program_id -> our conference key in the latest season before this one
    cbbdTeams: CbbdTeam[]; cbbdConferences: CbbdConference[]; linkFile: LinkFile;
  }
  interface SeasonChanges {
    conferenceLinks: number; programLinks: number;
    newPrograms: { school: string; conference: string }[];
    added: { school: string; conference: string }[];
    dropped: { name: string }[];                        // rows of this season CBBD no longer lists
    moved: { school: string; from: string; to: string }[];
    renamed: { from: string; to: string }[];
    detailChanges: { school: string; field: "mascot" | "primary_color" | "secondary_color"; from: string | null; to: string | null }[];
    differsFromCbbd: { name: string; field: "name" | "mascot" | "primary_color" | "secondary_color" | "conference"; ours: string | null; cbbd: string | null }[]; // frozen only
    cbbdOnly: string[];                                 // frozen only: CBBD teams with no row this season
    needsAttention: { school: string; issue: "no logo" | "no primary colour" | "no mascot" | "colours swapped for readability" | "near-white primary colour" }[];
    conferenceNames: { key: string; ours: string; cbbd: string }[];
  }
  planSeason(input: SeasonInput): { payload: SyncSeasonTeamsPayload; changes: SeasonChanges }
  ```
  Frozen: payload has only links (`new_programs`, `program_names`, `teams` empty); `unlinked` programs that have a row this season throw `RegistryError` listing them ("add them to pipeline/config/cbbd-links.json"); `differsFromCbbd` and `cbbdOnly` filled. Open: every CBBD team becomes an entry (linked program -> `program_id`; else `new_programs` + `cbbd_team_id`), but `teams` contains only entries that are new or whose `coalesce(new, old)` differs in some column; `program_names` only where `programs.name` differs from `school`; a new program whose predicted slug clashes with an existing program's slug (same rule as `program_slug`, applied only to predict) throws `RegistryError`. `!yearExists` is planned like an open season with no rows (dry-run preview); the CLI refuses `--write` for it.

- [ ] **Step 1: Write failing tests** with the Task 4 fixtures:
  - frozen 2026 with all 363 programs unlinked: payload has 363 program links, 32 conference links, empty `teams`; `differsFromCbbd` includes `{ name: "Iowa", field: "primary_color" }`; `cbbdOnly` is `["Le Moyne", "New Haven"]` (sorted); no `RegistryError`.
  - frozen 2026 with one of our 2026 teams whose program has no match and no link-file entry -> `RegistryError` naming it.
  - open 2027, all programs linked, no 2027 rows: `payload.teams.length === 365`; `newPrograms` schools are `["Le Moyne", "New Haven", "West Florida"]`; North Texas's entry has `primary_color: "#000000"`, `secondary_color: "#ffffff"` and `needsAttention` has it as "colours swapped for readability"; Le Moyne has "no primary colour" and "no logo"; Iowa's `team_logo` equals its 2026 logo from `latestLogos`; with `previousConferences` from `ours-2026.json`, `moved` includes `{ school: "Gonzaga", from: "wcc", to: "Pac-12" }` and has one entry per program whose 2027 conference differs from its 2026 one (27; compute the expected list in the test from the fixtures, not by hand); `dropped` is empty (no 2027 rows yet).
  - open 2027 re-plan after its rows exist and equal CBBD: `payload.teams` empty, `program_names` empty, every count zero.
  - open 2027 where CBBD's `mascot` is null for a team that has one: no team entry for it.
  - open 2027 where a 2027 row exists for St. Francis (PA): `dropped` lists it; it is not in `payload.teams`.
  - `!yearExists`: same payload as open with no rows.
- [ ] **Step 2: Run:** `npx vitest run tests/unit/pipeline/registry/planSeason.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement** `planSeason`. A move compares `previousConferences` with the key of our conference linked to the CBBD team's `conferenceId`; `from` is our key, `to` is CBBD's abbreviation.
- [ ] **Step 4: Run** - Expected: PASS. `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat(pipeline): plan a season's team registry changes`.

---

### Task 6: Report

**Files:**
- Create: `pipeline/report/renderSyncReport.ts`, `pipeline/report/index.ts`
- Create: `tests/unit/pipeline/report/renderSyncReport.test.ts`

**Interfaces:**
- Consumes: Task 5 `SeasonChanges`, models `SyncSeasonTeamsResult`.
- Produces: `renderSyncReport(input: { season: number; frozen: boolean; yearExists: boolean; mode: "dry run" | "written"; changes: SeasonChanges; result?: SyncSeasonTeamsResult; calls?: { used: number; remaining: number | null } }): string`.

Sections in this order, each omitted when empty: `# Team sync <season> (<frozen|open|no years row yet>, <mode>)` and a summary line of counts; `## Links`; `## New programs`; `## Teams added`; `## Dropped by CBBD`; `## Moved conference` (`school: from -> to`); `## Renamed`; `## Detail changes` (open) or `## Differs from CBBD (not changed: <season> is frozen)` (frozen); `## Needs attention before a snapshot`; `## Conference names (ours kept)`; `## Written` (the result counts, only when `result`); `## API calls` (`used this run: N, left this month: M`).

- [ ] **Step 1: Write failing tests:** empty changes render only the title, summary and API calls; frozen title says "frozen" and the differs header says "not changed: 2026 is frozen"; `!yearExists` title says "no years row yet" and the summary says `--write` needs the 2027 years row (created January 1 by stats.add_current_year()); each section appears with one sample line for a populated `SeasonChanges` (a snapshot-free assertion per section, e.g. `toContain("Gonzaga: WCC -> Pac-12")`).
- [ ] **Step 2: Run:** `npx vitest run tests/unit/pipeline/report` - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** - Expected: PASS.
- [ ] **Step 5: Commit** `feat(pipeline): Markdown report for the team sync`.

---

### Task 7: Repository and CLI

**Files:**
- Create: `infrastructure/db/TeamRegistryRepository.ts` (not exported from any barrel the app imports; if `infrastructure/db` has an index, leave it out of it)
- Create: `pipeline/cli/syncTeams.ts`
- Create: `tests/unit/infrastructure/teamRegistryRepository.test.ts`, `tests/unit/pipeline/cli/syncTeams.test.ts`
- Modify: `tests/unit/infrastructure/repositoryClients.test.ts` (TeamRegistryRepository uses service role), `package.json` (`"stats:sync-teams": "tsx pipeline/cli/syncTeams.ts"`)

**Interfaces:**
- Consumes: Tasks 2-6; models `SyncSeasonTeamsPayload`, `syncSeasonTeamsResultSchema`.
- Produces:
  ```ts
  class TeamRegistryRepository {
    constructor(supabase: SupabaseClient<Database> = createSupabaseServiceRoleClient())
    getYear(year: number): Promise<{ id: string; year: number } | null>
    hasPublishedSnapshot(yearId: string): Promise<boolean>
    getPrograms(): Promise<RegistryProgram[]>        // readAllPages, ordered by id
    getConferences(): Promise<RegistryConference[]>
    getTeams(yearId: string): Promise<RegistryTeam[]> // readAllPages
    getPreviousSeason(year: number): Promise<{ logos: Map<string, string>; conferences: Map<string, string> }>
      // logos: latest non-null team_logo per program from years < year; conferences: each program's conference key in the latest year < year
    syncSeasonTeams(payload: SyncSeasonTeamsPayload): Promise<SyncSeasonTeamsResult> // rpc, result parsed with the zod schema
  }
  // syncTeams.ts
  interface SyncDeps { repository: Pick<TeamRegistryRepository, "getYear" | "hasPublishedSnapshot" | "getPrograms" | "getConferences" | "getTeams" | "getPreviousSeason" | "syncSeasonTeams">; client: CbbdClient; linkFile: LinkFile; print: (text: string) => void }
  runSync(options: SyncOptions, deps: SyncDeps): Promise<0 | 1>
  ```
  The repository imports row and payload types from `models/teamRegistry` only, never from `pipeline/`.
  `runSync` order: repository reads (year, frozen, programs, conferences, teams, previous season) -> `client.reserve([teams(season), conferences])` -> `client.teams(season)`, `client.conferences()` -> `planSeason` -> if `write` and `!yearExists`: print report + "refused: no years row for <season>", return 1 -> if `write`: `syncSeasonTeams(payload)` (skipped when the payload has no links and no team/program changes) -> `client.info()` for calls left -> print report -> 0. Any thrown `CbbdError` / `RegistryError` / repository error: print `Failed: <message>`, return 1, nothing written. The entry (`main`) loads `.env` then `.env.local` with `dotenv` (`override: true` for the second), parses args, resolves the target (`--local` via `npx supabase status -o env`), builds a service-role client for that target's URL and key, a CBBD client with `cacheDir: .cache/cbbd`, and calls `runSync`; `process.exitCode` = its result. Missing `CBBD_API_KEY` -> "CBBD_API_KEY is not set (add it to .env.local)", exit 1, before any request.

- [ ] **Step 1: Write failing tests.** Repository: with a stub client (as `repositoryClients.test.ts` builds), each method maps rows and throws `Failed to ...: <message>` on an error; `syncSeasonTeams` calls `rpc("sync_season_teams", { payload })` and rejects a result missing a count. `repositoryClients.test.ts`: `TeamRegistryRepository` builds the service-role client once. `syncTeams.test.ts` (fake repository and a fake `CbbdClient` over the fixtures): dry run never calls `syncSeasonTeams` and prints a report containing "dry run"; `--write` calls it once with the planned payload and prints "## Written"; a second `--write` with rows equal to CBBD does not call `syncSeasonTeams`; `reserve` throwing -> returns 1, prints "Failed:", `syncSeasonTeams` not called; `--write` with no years row -> returns 1, prints "refused", not called; a `RegistryError` from planning -> 1, not called.
- [ ] **Step 2: Run:** `npx vitest run tests/unit/infrastructure tests/unit/pipeline/cli` - Expected: FAIL.
- [ ] **Step 3: Implement** the repository, `runSync`, `main`, and the npm script.
- [ ] **Step 4: Run** the same command, then the full suite `npx vitest run` (expected: all pass; the 2,113 existing tests unchanged), `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 5: Commit** `feat(pipeline): stats:sync-teams command`.

---

### Task 8: Local rehearsal, hosted dry runs, roadmap docs

**Files:**
- Modify: `docs/TEAM-STATS-PIPELINE.md`
- Nothing else committed from the rehearsal.

- [ ] **Step 1: Local rehearsal.** `npx supabase start` (full stack; `--local` needs `API_URL`), `npx supabase db reset`. Insert, by SQL against the local database only, years 2026 and 2027 and the 32 conferences with their `key` values (names: our hosted names; `is_power_conference` false is fine). Run `npm run stats:sync-teams -- --season 2027 --local --write`. Expected: exit 0; report shows 32 conferences linked, 365 programs created (local has no programs), 365 teams added, the moves section empty (no previous season locally), Le Moyne under needs attention. Run it again: exit 0, "used this run: 0", no `## Written` changes (all counts 0, or the write skipped), and `select count(*) from stats.input_changes` unchanged between the runs.
- [ ] **Step 2: Hosted dry runs (read-only).** `npm run stats:sync-teams -- --season 2026` and `-- --season 2027`. Expected 2026: frozen, 363 program links + 32 conference links planned, `Differs from CBBD` populated, `cbbdOnly` Le Moyne and New Haven. Expected 2027: "no years row yet", 365 teams planned, 27 moved, 3 new programs, St. Francis (PA) not in 2027. Save both reports in the plan workspace for the PR description. At most 4 CBBD calls in all today.
- [ ] **Step 3: Update `docs/TEAM-STATS-PIPELINE.md`:**
  - step 2 row: **Done (PR #<n>)**: client, link file, `stats:sync-teams`, `sync_season_teams`; CBBD season = our year (verified); from 2027 team name, mascot and colours come from CBBD (owner, 2026-12-22); logos and conference names stay ours; a season freezes at its first published snapshot, so the cache-key note becomes "not needed: frozen years are never changed"; hosted runs after merge: 2026 links, 2027 after January 1.
  - step 1c row: remove "; before that, record the update time of the Firebase 2026 document (the scrape window step 4 needs, see "To investigate")".
  - "To investigate": replace the "Window of the 2026 TeamRankings numbers" bullet with "**Window of the 2026 TeamRankings numbers:** the last scrape ran in early March 2026, before the conference tournaments (owner, 2026-12-22). Step 4 confirms the cutoff by testing a few dates (e.g. March 1, 5 and 8): `/stats/team/season` takes `startDateRange` / `endDateRange`." Also drop "(first task of step 2, once the key arrives)" from the free-tier bullet and record what step 2 confirmed (`/info`, `/teams`, `/conferences` work on the free key).
  - "How it works today" block: add a line for `stats:sync-teams`.
- [ ] **Step 4: Verify everything:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npx supabase test db`, `npm run db:types:check`. All pass.
- [ ] **Step 5: Commit** `docs: step 2 in the team stats roadmap`.
- [ ] **Step 6: Stop and ask the owner before pushing and opening the PR.** The PR body lists the two hosted dry-run reports and the post-merge hosted runs that need the owner's go-ahead (`--season 2026 --write --confirm-project <ref>` after merge; `--season 2027 --write ...` after January 1).
