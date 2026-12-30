# Team Stats Step 6 (Weekly Run) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GitHub Actions job that publishes each week's team stats and the season's final snapshot by itself, reports lasting problems in one issue, and an app that labels an unfinished season and opens on the last complete one.

**Architecture:** The workflow wakes daily and runs one command, `stats:scheduled`. Pure functions in `pipeline/schedule/` decide what is due and what the issue should become; the command wires them to step 5's `runRefresh` / `runPublish` and to two tiny HTTP clients (GitHub, Sentry). The app change is separate: `getYears` returns two more fields.

**Tech Stack:** TypeScript, tsx, vitest, GitHub Actions, GitHub REST API and Sentry cron check-ins over plain `fetch`. No new dependency, no migration.

**Spec:** `docs/superpowers/specs/2026-12-29-team-stats-step6-design.md`

## Global Constraints

- Branch `feat/team-stats-step6`. No hosted write, push or PR without the owner's go-ahead. Hosted dry runs are fine (about 12 CBBD calls each; use the day's cache).
- `stats:refresh`, `stats:publish`, their checks, limits and output don't change.
- A morning with nothing due makes no CBBD call.
- A US day is over at 10:00 UTC the next morning (`pipeline/cli/seasonDay.ts`). Never write a second version of that rule.
- Secret values never reach the log, job summary or issue.
- The app never imports `pipeline/`. No `any`, no `@ts-ignore`; `!` only in tests. Named exports through the folder's `index.ts`.
- TDD: each test is seen failing for the right reason first. Pipeline tests start with `// @vitest-environment node`.
- Commits: conventional prefix, ending with the session's `Co-Authored-By` line.

## Review Focus

1. **Player west of UTC:** "2027-01-03" must read "Jan 3" in Los Angeles too (Task 2).
2. **An error message quoting a key:** the issue is public, so the text must be clean even when the key is inside a longer string (Task 5).
3. **The owner publishes a later day by hand mid-week:** the job must do nothing, not bring older stats back (Task 3).
4. **GitHub's API is down on a morning when the stats publish fine:** the stats stay published, the run ends red, and no check-in is sent (Task 7).
5. **The draft id from an old email is released:** refused with a clear message, issue untouched (Task 7).

## Files

| File | Responsibility |
|---|---|
| `infrastructure/db/TeamStatsRepository.ts`, `application/useCases/tournament/GetYears.ts`, `app/api/years/route.ts` | published state per year |
| `src/functions/years/{defaultYearId,yearLabel,index}.ts` | the shared default and label |
| `pipeline/schedule/due.ts` | Selection Sunday, season, what is due |
| `pipeline/schedule/issue.ts` | what the issue should become; its text |
| `pipeline/sources/github/{client,index}.ts`, `pipeline/sources/sentry/{checkIn,index}.ts` | HTTP only, no decisions |
| `pipeline/cli/scheduled.ts`, `pipeline/cli/checkCbbd.ts` | the command; the read-only API check |
| `.github/workflows/team-stats.yml` | schedule, buttons, permissions |

---

### Task 1: Years say whether they are complete

**Files:** Modify `infrastructure/db/TeamStatsRepository.ts`, `application/useCases/tournament/GetYears.ts` (+ its `index.ts` if the type needs exporting), `app/api/years/route.ts`, `e2e/fixtures/league.ts` (new fields only). Test: `tests/unit/infrastructure/teamStatsRepository.test.ts`, `tests/unit/useCases/tournament/getYears.test.ts`, `tests/integration/years.test.ts`.

**Interfaces - Produces:**
- `interface PlayableYear { id: string; year: number; statsAsOf: string; isComplete: boolean }` exported from `GetYears.ts`; `getYears(): Promise<PlayableYear[]>`, still oldest first.
- `TeamStatsRepository.getPublishedYears(): Promise<{ yearId: string; statsAsOf: string; isComplete: boolean }[]>`, replacing `getYearIdsWithPublishedSnapshot` (delete it).

- [ ] **Step 1: Failing repository tests** for `getPublishedYears`, in the file's existing mock style. Rows arrive ordered by `published_at` descending:
  - Rows `(y27, 2027-01-10, not final)`, `(y27, 2027-01-03, not final)`, `(y26, 2026-03-15, final)` give `[{yearId: "y27", statsAsOf: "2027-01-10", isComplete: false}, {yearId: "y26", statsAsOf: "2026-03-15", isComplete: true}]`.
  - The last *published* wins, not the latest day: `(y27, 2027-01-03)` first and `(y27, 2027-01-10)` second gives `2027-01-03`.
  - The query filters `status = published` and orders by `published_at` descending; an error throws `Failed to fetch years with published stats: ...`.
- [ ] **Step 2: Failing use-case tests:** update the mocks to `getPublishedYears`; keep every existing case; a listed year equals `{ id, year, statsAsOf, isComplete }`, and a year without a published snapshot stays hidden.
- [ ] **Step 3: Failing route tests:** cache key `["years", "v2"]`; header `public, s-maxage=3600, stale-while-revalidate=3600`.
- [ ] **Step 4:** Run `npx vitest run tests/unit/infrastructure/teamStatsRepository.test.ts tests/unit/useCases/tournament/getYears.test.ts tests/integration/years.test.ts`. Expected: the new cases fail.
- [ ] **Step 5:** Implement (select `year_id, as_of, is_final`). Comment at the cache key: bump it when the shape changes, because entries outlive a deploy. Give the `E2E_YEARS` entries `isComplete: true` and a mid-March `statsAsOf`.
- [ ] **Step 6:** Same command: PASS. `npx tsc --noEmit`: clean, after adding the new fields to years faked in other tests.
- [ ] **Step 7: Commit** `feat(years): say which seasons are complete and how current their stats are`.

### Task 2: Default year and label on the Start screen and dashboard

**Files:** Create `src/functions/years/{defaultYearId,yearLabel,index}.ts` (export from `src/functions/index.ts`). Modify `src/components/UI/StartScreen.tsx`, `src/components/Dashboard/Dashboard.tsx`, `e2e/fixtures/league.ts`, `e2e/start.spec.ts`. Test: `tests/unit/functions/years.test.ts`, the two component tests.

**Interfaces - Consumes:** `PlayableYear` (`import type`). **Produces:** `defaultYearId(years: PlayableYear[] | undefined): string` ("" for none); `yearLabel(year: PlayableYear): string`.

- [ ] **Step 1: Failing unit tests:**

```ts
const y = (year: number, isComplete: boolean, statsAsOf = `${year}-03-15`) => ({ id: `y${year}`, year, isComplete, statsAsOf });

expect(defaultYearId([y(2025, true), y(2026, true), y(2027, false)])).toBe("y2026");
expect(defaultYearId([y(2025, true), y(2026, true), y(2027, true)])).toBe("y2027");
expect(defaultYearId([y(2027, false), y(2028, false)])).toBe("y2028");
expect(defaultYearId([])).toBe("");
expect(defaultYearId(undefined)).toBe("");

expect(yearLabel(y(2026, true))).toBe("2026");
// with process.env.TZ set to "America/Los_Angeles", then "Pacific/Auckland"
expect(yearLabel(y(2027, false, "2027-01-03"))).toBe("2027 (stats as of Jan 3)");
expect(yearLabel(y(2027, false, "2026-12-31"))).toBe("2027 (stats as of Dec 31)");
```

- [ ] **Step 2: Failing component tests:** in both components, with 2026 complete and 2027 unfinished: 2026 is selected first, the 2027 option reads "2027 (stats as of Jan 3)", and picking 2027 works. On the Start screen, a tournament year already in the store still wins.
- [ ] **Step 3:** Run them: FAIL. Implement; format with `Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" })`. Widen both selects (`w-36` today) so the longest label, "2027 (stats as of Mar 14)", isn't cut.
- [ ] **Step 4:** Run them: PASS.
- [ ] **Step 5: E2E:** add an unfinished year (one above the newest) to `E2E_YEARS`. In `start.spec.ts`, tagged so that it also runs at phone width: the newest complete year is selected; picking the unfinished one shows its whole label inside the trigger (`scrollWidth <= clientWidth` on the value element) and Start becomes enabled. Read `.claude/rules/e2e.md` first.
- [ ] **Step 6:** `npx playwright test start dashboard`: PASS.
- [ ] **Step 7: Commit** `feat(start): open on the last complete season and label an unfinished one`.

### Task 3: What is due

**Files:** Create `pipeline/schedule/due.ts`, `pipeline/schedule/index.ts`. Test: `tests/unit/pipeline/schedule/due.test.ts` (snapshots from `tests/factories/snapshot.factory.ts` or a local builder).

**Interfaces - Consumes:** `endOfDay`, `lastFinishedDay`; `SnapshotInfo`. **Produces:**
- `interface Due { season: number; day: string; final: boolean }`
- `selectionSunday(season: number): string`
- `latestDueDay(now: Date): Due`
- `whatIsDue(now: Date, snapshots: SnapshotInfo[]): Due | null` (the snapshots of `latestDueDay(now).season`)
- `isFirstMorning(due: Due, now: Date): boolean`: less than 24 hours since `endOfDay(due.day)`

- [ ] **Step 1: Failing tests:**

```ts
expect([2022, 2023, 2024, 2025, 2026, 2027, 2028].map(selectionSunday)).toEqual([
  "2022-03-13", "2023-03-12", "2024-03-17", "2025-03-16", "2026-03-15", "2027-03-14", "2028-03-12",
]);
```

`latestDueDay`:

| now (UTC) | season, day, final |
|---|---|
| 2027-01-01 09:59 | 2026, 2026-03-15, true |
| 2027-01-01 10:00 | 2027, 2026-12-31, false |
| 2027-01-04 09:59 | 2027, 2026-12-31, false |
| 2027-01-04 10:00 | 2027, 2027-01-03, false |
| 2027-01-08 11:17 | 2027, 2027-01-03, false |
| 2027-03-15 09:59 | 2027, 2027-03-07, false |
| 2027-03-15 10:00 | 2027, 2027-03-14, true |
| 2027-07-01 11:17 | 2027, 2027-03-14, true |

`whatIsDue` at 2027-01-05 11:17 (due day January 3): due with no snapshots; with only a draft of January 3; with a published one of December 31; with a published `teamrankings` one of January 3 that isn't final. Null with a published CBBD one of January 3; of January 4 (published by hand); with any final one. At 2027-03-16 11:17: still due with a published, non-final one of March 14; null with a final one.

`isFirstMorning` for January 3: true at 2027-01-04 11:17, false at 2027-01-05 10:00 and 11:17.

- [ ] **Step 2:** `npx vitest run tests/unit/pipeline/schedule`: FAIL. **Step 3:** Implement, all date arithmetic in UTC. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(pipeline): work out which stats day is due`.

### Task 4: A refresh returns how it ended

**Files:** Modify `pipeline/cli/refresh.ts`. Test: `tests/unit/pipeline/cli/refresh.test.ts` (existing cases stay unedited).

**Interfaces - Produces:** `interface RefreshResult { code: 0 | 1 | 2; outcome: Outcome; report: string }`; `refreshWithResult(options: RefreshOptions, deps: RefreshDeps): Promise<RefreshResult>`. It prints exactly what `runRefresh` prints today; `runRefresh` becomes `(await refreshWithResult(options, deps)).code`.

- [ ] **Step 1: Failing tests:** published gives `outcome.kind === "published"` and its `snapshotId`; held gives `"held"`, code 2; a CBBD error gives `"stopped"`, code 1; `report` equals the last text printed.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** the whole file passes.
- [ ] **Step 5: Commit** `refactor(pipeline): let a refresh return its outcome and report`.

### Task 5: What the issue should become

**Files:** Create `pipeline/schedule/issue.ts` (export from the index). Test: `tests/unit/pipeline/schedule/issue.test.ts`.

**Interfaces - Produces:**

```ts
/** What an issue is about: a due day (YYYY-MM-DD), the job's own setup, or the off-season check. */
export type ProblemKey = string;
export const SETUP = "setup", CBBD_CHECK = "cbbd-check";
export interface Problem { key: ProblemKey; summary: string; advice: string; report: string; opensNow: boolean }
export type RunResult = { kind: "fine"; message: string } | { kind: "problem"; problem: Problem };
export interface OpenIssue { number: number; key: ProblemKey | null }
export type IssueAction =
  | { kind: "none" }
  | { kind: "open"; body: string }
  | { kind: "update"; body: string; comment: string | null }
  | { kind: "close"; comment: string };
export function decideIssue(open: OpenIssue | null, result: RunResult, runUrl: string | null): IssueAction;
export function readIssueKey(body: string): ProblemKey | null;
export function redact(text: string, secrets: string[]): string;
```

- [ ] **Step 1: Failing tests for `decideIssue`:**

| Open issue | Result | Action |
|---|---|---|
| none | fine | none |
| any | fine | close, the comment is the message |
| none | problem, `opensNow` false | none |
| none | problem, `opensNow` true | open |
| same key | problem | update, no comment (whatever `opensNow` is) |
| other key | problem, `opensNow` false | none: the old issue stays as it is |
| other key | problem, `opensNow` true | update, the comment contains the summary |

- [ ] **Step 2: Failing tests for the text:** `readIssueKey` finds the key in a body `decideIssue` made (hidden first line `<!-- team-stats-job: 2027-01-03 -->`) and gives null for other text. The body holds, in order, summary, advice, run link, report. A 100,000-character report gives a body of at most 65,000 characters that still has the link and says it was cut.
- [ ] **Step 3: Failing tests for `redact`:** `redact("bad key abc123def in url?k=abc123def.", ["abc123def"])` gives `"bad key [redacted] in url?k=[redacted]."`; empty secrets are ignored; when one secret contains another, no part of the longer one is left.
- [ ] **Step 4:** FAIL. Implement. PASS.
- [ ] **Step 5: Commit** `feat(pipeline): decide what the job's issue should become`.

### Task 6: GitHub and Sentry clients

**Files:** Create `pipeline/sources/github/{client,index}.ts`, `pipeline/sources/sentry/{checkIn,index}.ts`. Test: `tests/unit/pipeline/sources/github/client.test.ts`, `tests/unit/pipeline/sources/sentry/checkIn.test.ts`, with a fake `fetch`.

**Interfaces - Produces:**

```ts
export const ISSUE_LABEL = "team-stats-job", ISSUE_TITLE = "Team stats job needs attention", WORKFLOW_FILE = "team-stats.yml";
export interface GithubClient {
  findOpenIssue(): Promise<{ number: number; body: string } | null>;
  openIssue(body: string): Promise<void>;
  updateIssue(number: number, body: string): Promise<void>;
  comment(number: number, body: string): Promise<void>;
  closeIssue(number: number): Promise<void>;
  /** Restarts the 60 days after which GitHub switches an idle schedule off. */
  keepScheduleOn(): Promise<void>;
}
export function createGithubClient(options: { token: string; repository: string; fetch?: typeof fetch }): GithubClient;

export const MONITOR_SLUG = "team-stats-job";
/** Null when Sentry took the check-in, otherwise what went wrong. Never throws. */
export function sendCheckIn(dsn: string | undefined, fetchImpl?: typeof fetch): Promise<string | null>;
```

- [ ] **Step 1: Failing GitHub tests**, checking method, path and body:
  - `findOpenIssue`: `GET /repos/{repository}/issues?state=open&labels=team-stats-job`; pull requests in the list are ignored; none gives null; a null body reads as "".
  - `openIssue`: creates the label first (422 "already exists" is fine), then posts the title, body, label and the repository owner as assignee.
  - `updateIssue` and `closeIssue`: `PATCH .../issues/{n}` with `{ body }` / `{ state: "closed" }`. `comment`: `POST .../issues/{n}/comments`. `keepScheduleOn`: `PUT .../actions/workflows/team-stats.yml/enable`.
  - A non-2xx answer throws `Failed to <verb> ...: <status> <message>`, without the token.
- [ ] **Step 2: Failing Sentry tests.** DSN `https://pub@o1.ingest.sentry.io/42` gives a POST to `https://o1.ingest.sentry.io/api/42/cron/team-stats-job/pub/` with exactly this JSON:

```json
{ "status": "ok", "monitor_config": { "schedule": { "type": "crontab", "value": "17 11 * * *" }, "timezone": "UTC", "checkin_margin": 720, "max_runtime": 30, "failure_issue_threshold": 2, "recovery_threshold": 1 } }
```

  A missing DSN gives "SENTRY_DSN is not set"; an invalid DSN, a 4xx and a network error each give a text and don't throw.
- [ ] **Step 3:** FAIL. Implement; every request has a 30-second timeout (`AbortSignal.timeout`). PASS.
- [ ] **Step 4: Commit** `feat(pipeline): GitHub issue and Sentry check-in clients`.

### Task 7: The command

**Files:** Create `pipeline/cli/scheduled.ts`, `pipeline/cli/checkCbbd.ts`. Modify `pipeline/cli/target.ts` (`parseScheduledArgs`), `package.json` (`"stats:scheduled": "tsx pipeline/cli/scheduled.ts"`). Test: `tests/unit/pipeline/cli/{scheduled,checkCbbd,target}.test.ts`.

**Interfaces - Consumes:** Tasks 3-6, `runPublish`. **Produces:**

```ts
export interface ScheduledOptions extends TargetOptions { release: string | null }  // local is always false
// usage: npm run stats:scheduled -- [--release <snapshot id>] [--write] [--confirm-project <ref>]

export interface Season {
  snapshotsOf(season: number): Promise<SnapshotInfo[]>;   // [] without a years row
  getSnapshot(id: string): Promise<SnapshotInfo | null>;
  refresh(run: { season: number; day: string | null; final: boolean; write: boolean }): Promise<RefreshResult>;
  release(run: { snapshot: string; final: boolean; write: boolean }): Promise<{ code: 0 | 1; report: string }>;
  checkCbbd(season: number, day: string): Promise<string>;   // report; throws on a problem
}
export interface ScheduledDeps {
  now: () => Date;
  /** Throws when a secret is missing: that is a problem to report, not a crash. */
  openSeason: () => Season;
  github: GithubClient | null;                // null only without --write
  checkIn: () => Promise<string | null>;
  secrets: string[];
  runUrl: string | null;
  print: (text: string) => void;              // log and job summary
}
export function runScheduled(options: ScheduledOptions, deps: ScheduledDeps): Promise<0 | 1>;
export function checkCbbd(client: CbbdReader, season: number, day: string): Promise<string>;  // CbbdReader: the client methods it uses
```

**Rules the tests pin:**
- **Order with `--write`:** read the open issue; work out what is due and act; apply `decideIssue`; `keepScheduleOn`; `checkIn`. Everything printed or sent to GitHub goes through `redact`.
- **Due:** `refresh` with the due season, day and final. Published or nothing to do is fine ("Published the stats of 2027-01-03."). Held, stopped and failed are a problem with the due day as key and `opensNow = !isFirstMorning`. The advice for held names the current snapshot id and the *Release a held draft* button, says that the id changes every morning, and says the job retries tomorrow.
- **Nothing due:** April to December on the 5th (UTC), or while the open issue's key is `cbbd-check`, run the off-season check; otherwise fine. Without `--write`, April to December always runs it.
- **Off-season check:** April to November `checkCbbd(season, selectionSunday(season))`. December: `refresh` of season + 1, day null, never writing; only `stopped` is a problem. Key `cbbd-check`, `opensNow` true.
- **`openSeason` or a snapshot read throws:** problem `setup`, `opensNow` true.
- **Without `--write`:** no issue, workflow or check-in call; nothing written; returns 0.
- **Release:** `final` is `asOf === selectionSunday(year)`. Refused: returns 1, the issue is untouched. Released: works out again what is due and closes the issue only if nothing is. No check-in and no `keepScheduleOn`.
- **Returns 1** only when an issue call threw (then no check-in) or a release was refused. A failing `keepScheduleOn` or check-in is a printed line.

- [ ] **Step 1: Failing tests, one per rule above,** with fake deps, plus:
  - nothing due on 2027-01-06: `refresh` and `checkCbbd` not called, check-in sent, returns 0;
  - `github.findOpenIssue` rejects while a day is due: `refresh` still runs and publishes; returns 1; no check-in;
  - `getSnapshot` gives null for an old id: returns 1, the print names the id, no issue call that writes;
  - an error containing a secret appears as `[redacted]` in both the print and the issue body.
- [ ] **Step 2: Failing season simulation:** a fake season whose `refresh` adds to an in-memory snapshot list, run daily at 11:17 UTC from 2027-01-01 to 2027-03-31. January 10 is held until its fourth try; the run of January 18 never happens (GitHub dropped it); Selection Sunday is held for a missing game on its first two tries. Expected: published days are December 31, every Sunday from January 3 to March 14, each once; exactly one final (March 14); two issues opened in all, both closed; never two open; no comment besides the closing ones; `refresh` called once per due day plus the 5 retries.
- [ ] **Step 3: Failing `checkCbbd` tests** with the existing CBBD fixtures or factories: reserves and fetches teams and conferences, fetches games and box scores until `endOfDay(day)`, builds the stats; the report has the counts of teams and games; a client or transform error is thrown on; no counted game throws.
- [ ] **Step 4: Failing flag tests:** `--release` needs a uuid; `--local` is refused; unknown flags show the usage.
- [ ] **Step 5:** Run them: FAIL. Implement. `main` builds the GitHub client from `GITHUB_TOKEN` and `GITHUB_REPOSITORY` (missing with `--write`: print and return 1), `runUrl` from `GITHUB_SERVER_URL`, `GITHUB_REPOSITORY` and `GITHUB_RUN_ID`, `secrets` from the three secret env values that are set, and appends what it prints to `GITHUB_STEP_SUMMARY` when set. `refreshWithResult` and `runPublish` get a print that collects, so the report is printed once. `connect` prints its target line through the same path.
- [ ] **Step 6:** `npx vitest run tests/unit/pipeline`: PASS. `npx tsc --noEmit` and `npm run lint`: clean.
- [ ] **Step 7: Commit** `feat(pipeline): stats:scheduled, the command the weekly job runs`.

### Task 8: The workflow and docs

**Files:** Create `.github/workflows/team-stats.yml`, `tests/unit/config/teamStatsWorkflow.test.ts`. Modify `README.md`, `CLAUDE.md`, `.claude/rules/database.md`, `docs/TEAM-STATS-PIPELINE.md`.

- [ ] **Step 1: Failing test** (reads the file as text): it exists at `.github/workflows/${WORKFLOW_FILE}`; its cron equals the one in the Sentry check-in (export that as `MONITOR_CRON` in Task 6's module); `secrets.CBBD_API_KEY` and `secrets.SUPABASE_SERVICE_ROLE_KEY` each appear once, after `npm ci`; no `${{ inputs` inside a `run:` block.
- [ ] **Step 2: Write the workflow:**

```yaml
name: Team stats

on:
  schedule:
    # Every morning, after a US day of games is over (10:00 UTC). The command decides whether anything is due.
    - cron: "17 11 * * *"
  workflow_dispatch:
    inputs:
      action:
        description: What to do
        type: choice
        options: [Run what is due, Check only, Release a held draft]
        default: Run what is due
      snapshot:
        description: "Release a held draft: the snapshot id shown in the issue"
        type: string

permissions:
  contents: read
  issues: write
  actions: write # keeps this schedule switched on

concurrency:
  group: team-stats
  cancel-in-progress: false

jobs:
  stats:
    name: Team stats
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    environment: team-stats
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 24
          check-latest: true
          cache: npm

      - run: npm ci

      - name: Run
        env:
          ACTION: ${{ inputs.action || 'Run what is due' }}
          SNAPSHOT: ${{ inputs.snapshot }}
          PROJECT: mowmxsorkncjycsomqpn
          NEXT_PUBLIC_SUPABASE_URL: https://mowmxsorkncjycsomqpn.supabase.co
          SUPABASE_SERVICE_ROLE_KEY: ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}
          CBBD_API_KEY: ${{ secrets.CBBD_API_KEY }}
          SENTRY_DSN: ${{ vars.SENTRY_DSN }}
          GITHUB_TOKEN: ${{ github.token }}
        run: |
          case "$ACTION" in
            "Run what is due") set -- --write --confirm-project "$PROJECT" ;;
            "Check only") set -- ;;
            "Release a held draft") set -- --release "$SNAPSHOT" --write --confirm-project "$PROJECT" ;;
            *) echo "unknown action $ACTION"; exit 1 ;;
          esac
          npm run stats:scheduled -- "$@"
```

- [ ] **Step 3:** The test passes. Lint the file with actionlint in Docker if Docker is running (`docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint`); otherwise say it was skipped.
- [ ] **Step 4: Docs.** README "Loading a season": the job, what the issue means, the three buttons, the Sentry alarm and how to switch the workflow back on (Actions, Team stats, Enable workflow); add `stats:scheduled` to the scripts table. `CLAUDE.md`: the command, the `team-stats` environment with its two secrets and `SENTRY_DSN`, and the years cache key. `database.md`: the scheduled job as a writer of snapshots and teams, `getPublishedYears`. Roadmap: step 6 row done ("PR pending"), `playable_from` dropped, the open questions it answers, the latest-snapshot lookup stays uncached.
- [ ] **Step 5: Commit** `feat(ci): the weekly team stats job`.

### Task 9: Rehearsal and handover

No product code. A bug found here gets a failing test in its owning task's file first.

- [ ] **Step 1: Local rehearsal** on a throwaway stack: a copied `supabase/`, its own `project_id`, ports +1000, `SUPABASE_WORKDIR`. Never reset the owner's `march-madness-game` stack. A script in the scratchpad calls `runScheduled` with a local `Season`, a fixed clock and a fake GitHub, on 2026 with the recordings in `.superpowers/sdd/2026-12-28-team-stats-step3/recorded/` (no CBBD calls). Expected: 2026-01-05 publishes January 4; 2026-01-06 does nothing; a week with 2% of the box scores removed is held, and its issue body shows an id that `release` publishes; 2026-03-16 publishes the final one; the next morning nothing is due.
- [ ] **Step 2: Hosted, read-only:** `npm run stats:scheduled` without `--write`. In December it dry-runs 2027 and reports no stop (about 12 CBBD calls). From January 1 at 10:00 UTC it says what it would publish.
- [ ] **Step 3: Full verification** (superpowers:verification-before-completion): `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run e2e`.
- [ ] **Step 4: PR text** in `.superpowers/sdd/pr-team-stats-step6.md`: what it does, the rehearsal results, and that merging lets the job publish 2027 by itself. The owner's part before the merge, with exact clicks: Settings, Environments, New environment `team-stats`; Deployment branches limited to `main`; secrets `CBBD_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY`; variable `SENTRY_DSN` (the value of `NEXT_PUBLIC_SENTRY_DSN` in Vercel).
- [ ] **Step 5: Stop** and ask the owner before pushing and opening the PR.

**After the merge:** run *Check only*; watch the first scheduled run; see the monitor appear in Sentry. Then the owner creates its alert rule (email on a new issue), and we prove it with two check-ins with `"status": "error"` followed by an `ok`: one email must arrive.
