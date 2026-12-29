# Team stats step 5: one command from CBBD to the game - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `stats:refresh` turns CBBD data into a checked, published stats snapshot; `stats:report` and `stats:publish` handle held drafts; the same command fills an empty local database.

**Architecture:** Pure modules (transform, checks, load payload, report) around one orchestrator, `runRefresh`, that takes its repositories, client and printer as arguments like `runSync` does. Everything is fetched, computed and checked before the first write. Writes use the existing database functions; there is no migration.

**Tech Stack:** TypeScript (strict), zod 4, supabase-js, vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-12-29-team-stats-step5-design.md`

## Global Constraints

- Branch `feat/team-stats-step5`. Conventional commits ending with the `Co-Authored-By` line. No `any`, `as any`, `@ts-ignore`. Never run `vitest -u`.
- **No hosted write, by anyone, in any task.** Hosted runs are dry runs in Task 10 only, at most 30 CBBD calls in all. Never print `CBBD_API_KEY` or a service key.
- The owner's running local stack (`march-madness-game`, port 54321/54322) is never written, reset or stopped. Rehearsals use a throwaway stack: copied `supabase/` folder, own `project_id`, ports +1000, `SUPABASE_WORKDIR`.
- `pipeline/` never imports `server-only` or Next; the app never imports `pipeline/` or `TeamStatSnapshotRepository`.
- Tests never call CBBD or a database.
- Limits, exactly: missing games > 1% hold, any with `--final`; fewer counted games than the last snapshot hold; league average moved > 0.01 (percentage) or > 0.5 (possessions) hold; a team with < 5 games hold; first load against 2026's averages > 0.03 or > 3 hold. A value equal to its limit passes.
- A day D ends at 10:00:00.000Z on D+1, inclusive. `as_of` is D.
- Exit codes: 0 published, nothing to do, draft saved as asked, dry run that would publish; 2 held; 1 stopped or failed.
- Recordings: `R` = `.superpowers/sdd/2026-12-28-team-stats-step3/recorded/` (git-ignored). Never re-record.

## Review Focus

1. A write that fails halfway (sync done, ingest failed; ingest done, publish failed): the report must say what went through and how to continue. (Task 7)
2. A gateway error where the write may have gone through: the message must say so, as the team sync's does. (Task 5)
3. Floating point at a limit, for example an average that moved exactly 0.01: must pass, not hold. (Task 4)
4. A stored `checks` value that isn't ours (2023-2026 hold other JSON): must be treated as "no details", never crash. (Task 5)
5. A run whose only missing game is one team's third game ever: the 1% rule passes, but the 5-game rule must still hold it. (Task 4)

## File Structure

| File | Responsibility |
|---|---|
| `pipeline/transform/boxScoreStats.ts`, `selectGames.ts`, `buildTeamSeasonStats.ts` | late box scores leave the game out |
| `pipeline/config/logos.json`, `colour-overrides.json`; `pipeline/registry/logos.ts`, `planSeason.ts` | a logo and colour for every team |
| `pipeline/cli/seasonDay.ts` | day to `until`; default day |
| `pipeline/cli/target.ts`, `runtime.ts` | flags of all commands; env, client and Supabase set-up shared by them |
| `pipeline/checks/limits.ts`, `checkSnapshot.ts`, `stored.ts`, `index.ts` | limits, stops / holds / notes, the shape saved in `checks` |
| `pipeline/load/draftPayload.ts`, `localReference.ts`, `index.ts` | ingest payload; a local stack's reference rows |
| `infrastructure/db/TeamStatSnapshotRepository.ts` | service-role reads and writes of snapshots |
| `pipeline/report/renderRefreshReport.ts`, `renderSnapshot.ts` | Markdown |
| `pipeline/cli/refresh.ts`, `report.ts`, `publish.ts` | the commands |

---

### Task 1: A late box score leaves its game out

**Files:** Modify `pipeline/transform/{selectGames,boxScoreStats,buildTeamSeasonStats}.ts`; tests beside the existing ones in `tests/unit/pipeline/transform/`.

**Interfaces:**
- Produces: `interface LeftOutGame { id: number; startDate: string; homeTeamId: number; awayTeamId: number; reason: string }`, exported from `selectGames.ts`. `CountedGame` gains `startDate: string`. `selectGames` also returns `leftOut: LeftOutGame[]`. `boxScoreStats` also returns `leftOut: LeftOutGame[]`, and its stats exclude those games for both teams. `buildTeamSeasonStats` also returns `leftOut: LeftOutGame[]` (both lists, by start date), and `gamesCounted` excludes them.

- [ ] **Step 1: Write the failing tests.** Existing tests that expect a problem for a late box score change to expect a left-out game; list them in the commit message.
  - `selectGames`: a final game with a null score is in `leftOut` with reason `"no final score yet"`, not in `problems`. A tie and a duplicate stay problems.
  - `boxScoreStats`, one case each: row absent (`"no box score yet"`), a null count, all zeros, no turnovers on either side (`"incomplete box score"`), points 6 off (`/box score has \d+-\d+ points/`). For each: `problems` is `[]`, `leftOut` has the game once, and **neither** team's `gamesCounted` includes it, also when only one team's row is late. Points 5 off still count.
  - Two rows for one team, or another opponent, stay in `problems`.
  - `buildTeamSeasonStats`: with game 14's away row removed, the result equals the result of a run without game 14 in `games` (same stats **and** ranks), plus `leftOut: [{ id: 14, ... }]`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/pipeline/transform`. Expected: the new cases fail on `leftOut` undefined or on a `TransformError`.
- [ ] **Step 3: Implement.** In `boxScoreStats`, read and judge both rows of a game before adding either to the totals. In `buildTeamSeasonStats`, remove the left-out games before `computeRatings`.
- [ ] **Step 4:** Same command. Expected: PASS, including the 2026 fixture tests, unchanged.
- [ ] **Step 5:** Commit `feat(pipeline): leave out games whose box score is late`.

### Task 2: A logo and a main colour for every team

**Files:** Create `pipeline/config/logos.json`, `pipeline/registry/logos.ts`, `public/team-logos/{le-moyne,new-haven,west-florida}.png`; modify `pipeline/config/colour-overrides.json`, `pipeline/registry/{planSeason,types,index}.ts`, `pipeline/cli/syncTeams.ts`; tests in `tests/unit/pipeline/registry/`.

**Interfaces:**
- Produces: `type LogoFile = Record<string, string>` (slug to path); `loadLogoFile(path?: string): LogoFile` (zod: every value matches `/^\/team-logos\/.+\.png$/`); `placeholderLogos(logoFile: LogoFile, publicDir?: string): Set<string>` returns the paths whose file has the same bytes as `pipeline/config/placeholder-logo.png`, so replacing a file is enough to clear its note. `SeasonInput` gains `logoFile: LogoFile` and `placeholderLogos: Set<string>`. `AttentionIssue` gains `"placeholder logo"`. `SyncDeps` gains both.

- [ ] **Step 1: Write the failing tests.**
  - Every path in `logos.json` exists under `public/`; it has the 363 hosted slugs plus the three new ones.
  - `planSeason`, 2027 fixture, nothing stored: Le Moyne, New Haven and West Florida get `/team-logos/<slug>.png`; no team has the issue `no logo` or `no primary colour`; those three have `placeholder logo`. Le Moyne gets `#046a38` / `#85714d`.
  - Order of precedence: the row's logo, then an earlier season's, then the file's.
  - An override for a slug that is neither ours nor a CBBD school's this season still throws (`/not one of our program slugs/`); for Le Moyne, not yet a program, it applies.
- [ ] **Step 2:** Run `npx vitest run tests/unit/pipeline/registry tests/unit/pipeline/cli`. Expected: FAIL on the missing module and fields.
- [ ] **Step 3: Build the data and implement.** `logos.json` comes from `.superpowers/sdd/2026-12-22-team-stats-step2/recorded/ours-2026.json` (`slug`, `team_logo`), sorted by slug. The placeholder is one neutral 250 x 250 basketball PNG without lettering, saved as `pipeline/config/placeholder-logo.png` and copied three times. Look up overrides and logos by `program?.slug ?? predictSlug(school)`.
- [ ] **Step 4:** Same command. Expected: PASS. Look at the placeholder at 32 px and 64 px.
- [ ] **Step 5:** Commit `feat(pipeline): give new programs a logo and Le Moyne its colours`.

### Task 3: Days and flags

**Files:** Create `pipeline/cli/seasonDay.ts`, `pipeline/cli/runtime.ts`; modify `pipeline/cli/target.ts`, `syncTeams.ts`; tests `tests/unit/pipeline/cli/{seasonDay,target}.test.ts`.

**Interfaces:**
- Produces: `endOfDay(day: string): string` (`"2026-03-08"` to `"2026-03-09T10:00:00.000Z"`; throws on a malformed or impossible date); `lastFinishedDay(now: Date): string`; `isFinished(day: string, now: Date): boolean`.
- `interface TargetOptions { local: boolean; write: boolean; confirmProject: string | null }`; `resolveTarget` takes `TargetOptions`. `SyncOptions extends TargetOptions`. `parseRefreshArgs(argv): RefreshOptions` with `RefreshOptions extends TargetOptions { season: number; day: string | null; final: boolean; draftOnly: boolean; refresh: boolean }`; `parseReportArgs(argv): { local: boolean; season: number | null; snapshot: string | null }`; `parsePublishArgs(argv): PublishOptions` with `PublishOptions extends TargetOptions { snapshot: string; final: boolean }`.
- `runtime.ts`: `connect(options: TargetOptions, print): { target: Target; supabase: SupabaseClient<Database> }` (loads env files, resolves the target, prints it) and `cbbdClient(refresh: boolean): CbbdClient`, moved out of `syncTeams.ts`'s `main` with its behaviour unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `lastFinishedDay`: `2027-01-04T09:59:59.999Z` gives `2027-01-02`; `2027-01-04T10:00:00.000Z` gives `2027-01-03`; `2027-01-01T12:00Z` gives `2026-12-31`; `2028-03-01T10:00Z` gives `2028-02-29`.
  - `endOfDay("2026-02-30")` and `endOfDay("2026-3-8")` throw.
  - Flags: each new flag read; `--final` with `--draft-only` refused; `stats:report` needs exactly one of `--season` and `--snapshot`; `--snapshot` must be a uuid; an unknown flag prints that command's own usage line.
- [ ] **Step 2:** Run `npx vitest run tests/unit/pipeline/cli`. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement**, with one flag reader behind the four parsers.
- [ ] **Step 4:** Same command. Expected: PASS, with the existing `syncTeams` and `target` tests unchanged.
- [ ] **Step 5:** Commit `feat(pipeline): season days and flags for the refresh commands`.

### Task 4: Checks

**Files:** Create `pipeline/checks/{limits,checkSnapshot,stored,index}.ts`, `tests/fixtures/cbbd/weekly-2026.json`; tests `tests/unit/pipeline/checks/`.

**Interfaces:**
- Consumes: `LeftOutGame`, `TeamSeasonStatsEntry`, `SeasonPlan`.
- Produces:
```ts
type StatName = keyof TeamStatColumns;
interface SnapshotSummary { gamesCounted: number; stats: Map<number, TeamStatColumns> } // by CBBD team id
interface CheckInput {
  built: ReturnType<typeof buildTeamSeasonStats>;
  plan: SeasonPlan; frozen: boolean; final: boolean;
  schools: Map<number, string>;
  previous: SnapshotSummary | null;
}
interface CheckLine { name: string; passed: boolean; detail: string }
interface CheckResult {
  stops: string[]; holds: string[]; lines: CheckLine[];
  biggestChanges: { school: string; stat: StatName; from: number; to: number }[];
  missingGames: number;
}
function checkSnapshot(input: CheckInput): CheckResult;
function leagueAverages(stats: Iterable<TeamStatColumns>): Record<StatName, number>;
```
- `stored.ts`: `storedChecksSchema` (zod) and `type StoredChecks = { version: 1; gamesCounted: number; gamesNotFinal: number; rowsWithoutPossessions: number; leftOut: { game: number; teams: string; date: string; reason: string }[]; holds: string[]; lines: CheckLine[]; biggestChanges: CheckResult["biggestChanges"] }`; `readStoredChecks(value: unknown): StoredChecks | null` (null for anything else).
- `limits.ts`: `LIMITS` with the Global Constraints' values and `BASELINE_2026: Omit<Record<StatName, number>, rank columns>`, each with a comment giving its measurement.

- [ ] **Step 1: Measure.** From the recordings, run step 3's transform for the 12 weekly cutoffs of `weekly-drift.ts` (`R/../weekly-drift.ts`) and write `weekly-2026.json`: `[{ day, gamesCounted, minGames, averages }]`. `BASELINE_2026` is the `2025-12-31` entry.
- [ ] **Step 2: Write the failing tests.**
  - Each hold just inside, **exactly at** and just past its limit: 1 missing of 100 passes and 2 of 100 hold; `final` with 1 missing holds; 99 counted after 100 holds; a move of exactly 0.01 and 0.5 passes (compare with a 1e-9 margin); a team with 4 games holds and 5 passes; the first-load limits.
  - Averages use only teams in both snapshots.
  - Each stop, naming the team: out of range (possessions 39.9 and 100.1; a percentage of 0 and 1); no logo, no mascot, no primary colour (from `plan.changes.needsAttention`); a dropped row; in a frozen season a CBBD-only team and a row CBBD doesn't list. `near-white primary colour`, swapped colours and `placeholder logo` never stop.
  - `biggestChanges`: at most 10 each for percentages, possessions, `rpi_rank`, `schedule_strength_rank`, largest first; empty without a previous snapshot.
  - Every week of `weekly-2026.json` against the one before passes the drift and game-count limits, and the first passes the first-load ones.
  - `readStoredChecks({})`, `null` and `{ version: 2 }` give null; a round trip through JSON gives the same value.
- [ ] **Step 3:** Run `npx vitest run tests/unit/pipeline/checks`. Expected: FAIL, module missing.
- [ ] **Step 4: Implement.** For a frozen season, use `differsFromCbbd` entries with `field: "name"` and `cbbd: null`, and `cbbdOnly`.
- [ ] **Step 5:** Same command. Expected: PASS. Commit `feat(pipeline): checks that stop or hold a snapshot`.

### Task 5: Snapshot repository and draft payload

**Files:** Create `infrastructure/db/TeamStatSnapshotRepository.ts`, `pipeline/load/{draftPayload,index}.ts`; modify `tests/unit/infrastructure/repositoryClients.test.ts`; tests `tests/unit/infrastructure/TeamStatSnapshotRepository.test.ts`, `tests/unit/pipeline/load/draftPayload.test.ts`.

**Interfaces:**
```ts
interface SnapshotInfo { id: string; yearId: string; year: number; source: "teamrankings" | "cbbd"; asOf: string;
  status: "draft" | "published"; isFinal: boolean; checks: Json; createdAt: string; publishedAt: string | null }
class TeamStatSnapshotRepository {
  constructor(supabase?: SupabaseClient<Database>)                       // default: service role
  listSnapshots(yearId: string): Promise<SnapshotInfo[]>                 // newest as_of first, then created_at
  getSnapshot(id: string): Promise<SnapshotInfo | null>
  getStatsByCbbdId(snapshotId: string): Promise<Map<number, TeamStatColumns>>  // numbers, never strings; paged
  ingest(payload: SnapshotPayload): Promise<string>
  publish(snapshotId: string, final: boolean): Promise<void>
}
interface SnapshotPayload { year: number; source: "cbbd"; as_of: string; checks: StoredChecks;
  teams: ({ team_id: string } & TeamStatColumns)[] }
function draftPayload(input: { season: number; day: string; checks: StoredChecks; entries: TeamSeasonStatsEntry[];
  programs: RegistryProgram[]; teams: RegistryTeam[] }): SnapshotPayload
```
- `SnapshotPayload` and `StoredChecks`' type live in `models/teamRegistry/` if `infrastructure/` would otherwise import `pipeline/`; it must not.

- [ ] **Step 1: Write the failing tests.** Repository: the RPC names and arguments; numeric strings become numbers; more than 1,000 rows are read in pages; an RPC error with status 0, 502, 503 or 504 says the write may have gone through, others don't. Payload: matched by `cbbd_team_id` whatever the names; no `cbbdTeamId` or `gamesCounted` keys; an entry without a row, or a row without an entry, throws naming it. `repositoryClients`: built on service role.
- [ ] **Step 2:** Run both files. Expected: FAIL, modules missing.
- [ ] **Step 3: Implement**, sharing `UNSURE_STATUSES` with `TeamRegistryRepository`.
- [ ] **Step 4:** Run them again. Expected: PASS. Commit `feat(pipeline): read and write stats snapshots`.

### Task 6: Reports

**Files:** Create `pipeline/report/{renderRefreshReport,renderSnapshot}.ts`; modify `renderSyncReport.ts` (export its `section` helper and a `syncSections(...)` without title and API calls), `index.ts`; tests `tests/unit/pipeline/report/`.

**Interfaces:**
```ts
type Outcome =
  | { kind: "published" | "draft saved" | "held"; snapshotId: string }
  | { kind: "nothing to do" } | { kind: "stopped"; problems: string[] }
  | { kind: "dry run"; would: "publish" | "save a draft" | "hold" | "do nothing" }
  | { kind: "failed"; message: string; done: ("team sync" | "draft")[]; snapshotId?: string };
function renderRefreshReport(input: { outcome: Outcome; target: Target; season: number; day: string; final: boolean;
  checks: StoredChecks | null; sync: SyncReport | null; calls: { used: number; remaining: number | null } }): string;
function publishCommand(target: Target, snapshotId: string, final: boolean): string;
function renderSnapshot(snapshot: SnapshotInfo): string;       // for stats:report and stats:publish
function renderSnapshotList(season: number, snapshots: SnapshotInfo[]): string;
```

- [ ] **Step 1: Write the failing tests.** Section order as in the spec; the outcome line for each `Outcome`; held: every reason, then the exact command (`npm run stats:publish -- --snapshot <id> --write --confirm-project <ref>`, or `--local --write`; `--final` kept); failed after the sync: says the sync went through and to run the command again; failed after the draft: gives the publish command; left-out games with teams, date and reason, `none` when empty; teams on the placeholder logo; a snapshot with foreign `checks` prints `no details stored`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/pipeline/report`. Expected: FAIL.
- [ ] **Step 3: Implement.** `stats:sync-teams`' output must not change: its tests pass untouched.
- [ ] **Step 4:** Same command. Expected: PASS. Commit `feat(pipeline): refresh and snapshot reports`.

### Task 7: `stats:refresh`

**Files:** Create `pipeline/cli/refresh.ts`; modify `pipeline/cli/syncTeams.ts` (export `readAndPlan(season, deps)`, used by both), `package.json` (`"stats:refresh": "tsx pipeline/cli/refresh.ts"`); test `tests/unit/pipeline/cli/refresh.test.ts`.

**Interfaces:**
```ts
interface RefreshDeps {
  registry: SyncDeps["repository"]; snapshots: Pick<TeamStatSnapshotRepository, keyof TeamStatSnapshotRepository>;
  client: Pick<CbbdClient, "info" | "reserve" | "teams" | "conferences" | "games" | "teamBoxScores" | "billableCalls">;
  linkFile: LinkFile; colourOverrides: ColourOverrides; logoFile: LogoFile; placeholderLogos: Set<string>;
  target: Target; now: () => Date; print: (text: string) => void;
  ensureLocalReference?: () => Promise<void>;   // Task 9
}
function runRefresh(options: RefreshOptions, deps: RefreshDeps): Promise<0 | 1 | 2>;
```

- [ ] **Step 1: Write the failing tests** with fakes that record calls in order, on a small league (reuse Task 1's three-team set with enough games per team to pass the 5-game rule):
  - a clean `--write` run calls `syncSeasonTeams`, `getTeams`, `ingest`, `publish(id, false)` in that order; exit 0;
  - the sync is skipped when it has no changes;
  - dry run, any stop, a transform error, a client error: no write method called; exits 0 or 2, then 1;
  - held: `ingest` but no `publish`, exit 2; `--draft-only`: the same calls, exit 0 even when a hold fails, with the holds shown;
  - `--final`: `publish(id, true)`;
  - same day and identical stats live: nothing written, exit 0; with `--final`, written; a different day, written;
  - `previous` is the latest published `cbbd` snapshot, not a draft, not `teamrankings`;
  - `--write` for a year without a row, or with a final snapshot, is refused before any CBBD call; a dry run for both works;
  - a `--day` that isn't over is refused before any call;
  - ingest fails after the sync, and publish fails after the ingest: exit 1 and the report's `done` list;
  - a failing `info()` at the end doesn't hide a finished write.
- [ ] **Step 2:** Run the file. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** in the spec's order ("The run").
- [ ] **Step 4:** Run `npx vitest run tests/unit/pipeline`. Expected: PASS. Commit `feat(pipeline): stats:refresh`.

### Task 8: `stats:report` and `stats:publish`

**Files:** Create `pipeline/cli/{report,publish}.ts`; modify `package.json` (both scripts); tests beside the others.

**Interfaces:** Produces `runReport(options, deps): Promise<0 | 1>` and `runPublish(options, deps): Promise<0 | 1>`, with `deps` of `{ registry: Pick<TeamRegistryRepository, "getYear">; snapshots; target; print }`.

- [ ] **Step 1: Write the failing tests.** Report: a season's list; one snapshot; an unknown season or id exits 1. Publish: prints the snapshot's report first; without `--write` publishes nothing and says so; refuses an unknown id, a published snapshot, a draft whose `asOf` is before the live snapshot's, and a season with a final one; otherwise `publish(id, final)`, exit 0.
- [ ] **Step 2:** Run them. Expected: FAIL. **Step 3:** Implement. **Step 4:** Expected: PASS.
- [ ] **Step 5:** Commit `feat(pipeline): stats:report and stats:publish`.

### Task 9: Fill an empty local database

**Files:** Create `pipeline/config/local-reference.json`, `pipeline/load/localReference.ts`; modify `pipeline/cli/refresh.ts` (`main` passes `ensureLocalReference` for `--local --write`); tests `tests/unit/pipeline/load/localReference.test.ts`.

**Interfaces:** Produces `ensureLocalReference(target: Target, supabase: SupabaseClient<Database>, season: number): Promise<void>`.

- [ ] **Step 1: Write the failing tests.**
  - A hosted `Target` throws before any query, also when its URL is local but `mode` is `"hosted"`, and when `mode` is `"local"` but the URL isn't local.
  - The file has the 32 conference keys and names, 363 programs with unique slugs and CBBD ids, and the round names `roundNames.ts` knows, with points 10, 20, 40, 80, 160, 320 for the scored ones; every key and slug in `cbbd-links.json` is in it.
  - Only absent rows are inserted; a full database gets no insert; a missing year gets its `years` and `tournament_scoring_rules` rows.
  - `runRefresh`: called before `readAndPlan`, only for `--local --write`; a local dry run on an empty database says to run with `--write` first.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Data: conferences from `set_conference_keys()` in `20261221141749_team_stats_schema.sql`; programs from step 2's `ours-2026.json` (slug, name) joined on slug with `R/tr-2026.json` (`teams.programs.cbbd_team_id`). No hosted read is needed.
- [ ] **Step 4:** Run `npx vitest run tests/unit/pipeline`. Expected: PASS. Commit `feat(pipeline): fill an empty local database`.

### Task 10: Replay, rehearsal, dry runs, docs

- [ ] **Step 1: Replay** (local script, kept in the git-ignored workspace): `runRefresh` with fake repositories over the recordings for the 12 weeks, each compared with the one before. Expected: exit 0 every week. With a seeded 2% of games' box scores removed: exit 2 every week. Save the table for the PR.
- [ ] **Step 2: Rehearsal** on the throwaway stack, with the CBBD responses served from the day's cache after the first run:
  - `stats:refresh -- --local --season 2026 --day 2026-03-15 --write` on the empty database: exit 0, one published snapshot, 365 teams, none without a logo, mascot or colour;
  - the same again: "nothing to do", no new row;
  - `--draft-only`, then `stats:report` and `stats:publish --write`: published;
  - `npx supabase test db` still passes on a fresh throwaway stack.
- [ ] **Step 3: Play** one full game in the browser with the app pointed at the throwaway stack: the season, the bracket, the tournament, the recap; the bracket is saved; Le Moyne shows the placeholder logo. Then stop and remove only the throwaway stack.
- [ ] **Step 4: Hosted dry runs** (read-only): `--season 2026` stops and names Le Moyne and New Haven; `--season 2027` reports no team without a logo or colour. Record calls used.
- [ ] **Step 5: Docs**, as listed in the spec: README, `CLAUDE.md`, `.claude/rules/database.md`, roadmap.
- [ ] **Step 6: Full checks**, in parallel: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`; then `npm run build`. Expected: all pass.
- [ ] **Step 7:** Commit `docs: step 5 done, loading a season`.
