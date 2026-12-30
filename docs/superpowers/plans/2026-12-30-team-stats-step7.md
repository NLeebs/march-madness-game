# Team Stats Step 7 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new season creates itself, every logo is `/team-logos/<slug>.png` with a basketball for a missing file, and one GitHub issue lists what the owner still has to do.

**Architecture:** A Next.js rewrite serves the basketball when a logo file doesn't exist. The pipeline derives a logo's path from the program slug, so `logos.json` goes away. `stats:refresh` creates the season just before its first write, and the daily job keeps a second GitHub issue, whose text is decided by a pure function.

**Tech Stack:** Next.js 16, TypeScript (strict), Supabase, zod, vitest, Playwright, pgTAP, GitHub REST API.

**Spec:** `docs/superpowers/specs/2026-12-30-team-stats-step7-design.md`

## Global Constraints

- Two PRs. Tasks 1-7 are the first (`feat/team-stats-step7`). Task 8 is the second, on its own branch, started only when the first is live.
- The first PR merges only after the January 1, 2027 publish has gone well. The second merges only with the owner's go-ahead: it changes production data.
- No hosted writes from a laptop. Pushing, opening and merging PRs need the owner's OK.
- The old folders in `public/team-logos/` stay (step 8 deletes them).
- Logo files: PNG, 250x250, under 20 KB, named `<slug>.png`.
- Only the current season may be created on the hosted project: it turns to year N on January 1 of N at 10:00 UTC.
- No new dependency. No migration in the first PR.
- No `any`, no `@ts-ignore`; export through the barrels; conventional commits ending with the co-author line.
- The repository is public: no secret and no email address in code, docs, issues or PRs.

## Review Focus

1. The owner edits the to-do issue in the browser, which saves `\r\n` line ends: the job still finds its markers and keeps the owner's text as it is (Task 5).
2. The owner ticks a school or types inside the job's part: the job's next run puts its own part right and leaves the rest alone (Task 5).
3. A run died between the year and its scoring rules: the next run adds the rules (Task 3).
4. A logo saved as `Le-Moyne.png` works on Windows but not on the site: it counts as missing (Task 2).
5. A school whose name loses letters in its slug (`San José State` -> `san-jos-state`): the issue shows the exact file name to use (Task 5).

---

### Task 1: The basketball for a missing logo, and the flat files

**Files:**
- Modify: `next.config.js`, `e2e/fixtures/league.ts:13`
- Move: `pipeline/config/placeholder-logo.png` is copied to `public/placeholder-team-logo.png` (the original goes in Task 2)
- Create: `public/team-logos/<slug>.png` for all 366 schools, `e2e/logos.spec.ts`, `tests/unit/config/teamLogos.test.ts`

**Interfaces:**
- Produces: every file `public/team-logos/<slug>.png`; the rewrite `/team-logos/:slug.png` -> `/placeholder-team-logo.png`.

- [ ] **Step 1: Write the failing e2e tests** in `e2e/logos.spec.ts`

```ts
const optimized = (path: string) => `/_next/image?url=${encodeURIComponent(path)}&w=64&q=75`;

test("a school without a logo file gets the basketball, also through next/image", async ({ request }) => {
  const ball = await (await request.get("/placeholder-team-logo.png")).body();
  const missing = await request.get("/team-logos/no-such-school.png");
  expect(missing.status()).toBe(200);
  expect((await missing.body()).equals(ball)).toBe(true);

  const small = await request.get(optimized("/team-logos/no-such-school.png"));
  expect(small.status()).toBe(200);
  expect(small.headers()["content-type"]).toMatch(/^image\//);
  expect((await small.body()).equals(await (await request.get(optimized("/placeholder-team-logo.png"))).body())).toBe(true);
});

test("a school with a logo file gets its own", async ({ request }) => {
  const ball = await (await request.get("/placeholder-team-logo.png")).body();
  const duke = await request.get("/team-logos/duke.png");
  expect(duke.status()).toBe(200);
  expect((await duke.body()).equals(ball)).toBe(false);
  expect((await request.get("/team-logos/acc/DukeLogo.png")).status()).toBe(200);
});
```

Add a third test, "shows the basketball in the game": `test.use({ backendOptions: { teamStats } })` with the e2e league where every team's `logo` is `/team-logos/no-such-school.png`. Start the game, then poll until the first `img[alt="Team Logo"]` has `complete && naturalWidth > 0`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx playwright test e2e/logos.spec.ts --project=laptop` (nothing may listen on port 3100)
Expected: the first and third fail with 404 or a zero width; the second fails because `/team-logos/duke.png` doesn't exist.

- [ ] **Step 3: Copy the files.** With a one-off script in the scratchpad (not committed), copy each `public<path>` in `pipeline/config/logos.json` to `public/team-logos/<slug>.png`. Then copy the three files in `.superpowers/sdd/step7-logos/` over their placeholders. Copy the placeholder to `public/placeholder-team-logo.png`.

- [ ] **Step 4: Add the rewrite** as `async rewrites()` on `nextConfig`, returning `{ beforeFiles: [], afterFiles: [], fallback: [{ source: "/team-logos/:slug.png", destination: "/placeholder-team-logo.png" }] }`. Keep it working inside `withSentryConfig`. Set `LOGO` in `e2e/fixtures/league.ts` to `/team-logos/duke.png`.

- [ ] **Step 5: Run the e2e file again.** Expected: 3 passed. If only the `/_next/image` part fails, stop using the rewrite: build `src/components/UI/TeamLogo.tsx` (props of `next/image`, switches `src` to `/placeholder-team-logo.png` in `onError`), use it in `TeamBar`, `StatListItem`, `TopStatListItem` and `TournamentRecapDialog`, and keep only the third test for the missing case. Record it as a ruling.

- [ ] **Step 6: Write `tests/unit/config/teamLogos.test.ts`** and see it pass; rename one file to see it fail, then undo that. Assertions, over the `.png` files directly in `public/team-logos/`:
  - each name matches `/^[a-z0-9]+(-[a-z0-9]+)*\.png$/`; each file starts with the PNG signature, is 250x250 (bytes 16-23 of the header) and is under 20,480 bytes
  - every slug of `buildRegistryPrograms()` plus `le-moyne`, `new-haven` and `west-florida` has a file (366 in all)
  - none equals `public/placeholder-team-logo.png` byte for byte

- [ ] **Step 7: Commit** `feat: team logos by school, and a basketball for a missing one`

- [ ] **Step 8: Prove it on Vercel.** With the owner's OK, push the branch. On the preview, request `/_next/image` for `/team-logos/no-such-school.png` and `/team-logos/duke.png`: both 200 with an image type, and different bytes. If the preview asks for a login, ask the owner to open both links. If it fails only there, take the fallback of Step 5.

### Task 2: The pipeline takes the logo path from the slug

**Files:**
- Modify: `pipeline/registry/{logos,planSeason,types}.ts`, `pipeline/checks/checkSnapshot.ts:84-87`, `pipeline/cli/{syncTeams,refresh,scheduled}.ts`, `infrastructure/db/TeamRegistryRepository.ts`
- Delete: `pipeline/config/logos.json`, `pipeline/config/placeholder-logo.png`
- Test: `tests/unit/pipeline/registry/{logos,planSeason}.test.ts`, `tests/unit/pipeline/checks/checkSnapshot.test.ts`, `tests/unit/pipeline/cli/{syncTeams,refresh}.test.ts`, `tests/unit/pipeline/report/*.test.ts`, `tests/unit/infrastructure/teamRegistryRepository.test.ts`

**Interfaces:**
- Produces, from `@/pipeline/registry`:
  - `logoPath(slug: string): string`
  - `loadLogoSlugs(dir?: string): Set<string>` (default `public/team-logos`; the names of the `.png` files directly in it, from a listing)
- `SeasonInput`, `SyncDeps` and `RefreshDeps` lose `logoFile`, `placeholderLogos` and (`SeasonInput`) `latestLogos`; they gain `logoSlugs: ReadonlySet<string>`.
- `AttentionIssue`: `"no logo"` and `"placeholder logo"` become the one `"no logo file"`.
- `TeamRegistryRepository.getPreviousSeason(year)` becomes `getPreviousConferences(year: number): Promise<Map<string, string>>`.

- [ ] **Step 1: Write the failing tests**
  - `logos.test.ts`: `logoPath("san-jos-state")` is `/team-logos/san-jos-state.png`. In a temporary folder with `iowa.png`, `Le-Moyne.png`, `duke.svg` and `acc/DukeLogo.png`, `loadLogoSlugs(dir)` has `iowa`, and has neither `le-moyne` nor `duke` nor `DukeLogo`.
  - `planSeason.test.ts`: in an open season a stored `/team-logos/bigTen/IowaLogo.png` and a stored null both become `/team-logos/iowa.png`; a new program gets `/team-logos/le-moyne.png`; a slug outside `logoSlugs` gives the issue `no logo file`, in an open and in a frozen season, and a frozen season's payload stays empty; an override for `le-moyne` is accepted when only `logoSlugs` has it, and refused when nothing has it.
  - `checkSnapshot.test.ts`: `no logo file` isn't a stop. The check's name becomes `"Mascot and main colour"`.
  - `refresh.test.ts`: with `logoSlugs` without `cedar`, a `--write` run publishes and its report has `- Cedar: no logo file`. The two tests that stop on a missing logo use a missing mascot instead.
- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline tests/unit/infrastructure`. Expected: the new assertions fail.
- [ ] **Step 3: Implement.** Judge a missing file by the slug, never by the stored path. Remove what nothing uses any more: `LogoFile`, `loadLogoFile`, `placeholderLogos`, the logo half of `getPreviousSeason`. In `scheduled.ts`, take the word "logo" out of the two pieces of advice that call a missing logo a problem.
- [ ] **Step 4: Run** the same tests, `npx tsc --noEmit` and `npm run lint`. Expected: all pass. `grep -rn "logos.json\|placeholderLogos\|logoFile" pipeline tests infrastructure` finds nothing.
- [ ] **Step 5: Commit** `feat(pipeline): a missing logo no longer stops a season`

### Task 3: The refresh creates the season

**Files:**
- Create: `pipeline/config/scoring-rules.json` (moved out of `local-reference.json`), `pipeline/load/scoringRules.ts`
- Modify: `pipeline/cli/{seasonDay,refresh,scheduled}.ts`, `pipeline/schedule/due.ts`, `pipeline/load/{localReference,index}.ts`, `pipeline/report/{renderSyncReport,renderRefreshReport}.ts`, `infrastructure/db/TeamRegistryRepository.ts`
- Test: the matching unit tests, `tests/unit/pipeline/load/scoringRules.test.ts`

**Interfaces:**
- Produces:
  - `currentSeason(now: Date): number` in `seasonDay.ts`: the year of the day after `lastFinishedDay(now)`; `latestDueDay` uses it
  - `loadScoringRules(path?: string): ScoringRules`, with `ScoringRules = { description: string; version: string }` declared in `models/teamRegistry`, because the repository may not import from `pipeline/`
  - `TeamRegistryRepository.ensureSeason(year: number, rules: ScoringRules): Promise<{ id: string; created: boolean }>`
  - `RefreshDeps` gains `scoringRules: ScoringRules`; `Progress.done` and the "failed" outcome may list `"season"`
  - `ensureLocalReference(target, supabase)` loses its season and no longer adds a year or rules

- [ ] **Step 1: Write the failing tests**
  - `currentSeason`: `2026-12-31T11:17Z` -> 2026; `2027-01-01T09:59:59Z` -> 2026; `2027-01-01T10:00:00Z` -> 2027; `2027-07-01T00:00Z` -> 2027.
  - `scoringRules.test.ts`: the loaded description and version both occur in `supabase/migrations/20261109211343_add_current_year.sql`.
  - `ensureSeason`: with neither row, inserts both and returns `created: true`; with both, inserts nothing and returns `created: false`; with the year but no rules, inserts only the rules (Review Focus 3); a year that appears between the read and the insert is used, not an error; a database error throws `Failed to create season 2027: ...`.
  - `refresh.test.ts`, hosted with no year: at `NOW` a `--write` run for 2027 calls `ensureSeason`, `syncSeasonTeams`, `ingest`, `publish` in that order; a run that a check stops never calls it; a run for 2028, and one for 2027 at `2026-12-31T11:17Z`, are refused before any CBBD call; if `ensureSeason` throws, the outcome is `failed`; if the sync then throws, `done` is `["season"]`.
  - `refresh.test.ts`, local with no year: `--season 2026 --write` goes through the same `ensureSeason`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline tests/unit/infrastructure`. Expected: the new assertions fail.
- [ ] **Step 3: Implement.**
  - In `ensureSeason`, write with `upsert(..., { onConflict: "year", ignoreDuplicates: true })` (rules: `onConflict: "year_id"`), then read the id.
  - Call it right after `progress.writing = true`, on every write, so that a half-done season heals.
  - Refusal, when the row is missing on a hosted run and `season !== currentSeason(now)`: `` `there is no ${season} season: a run creates only the current one, ${current}. Season N is created from January 1 of N, 10:00 UTC` ``
  - Line in the sync report: `` `There is no ${season} season yet: \`stats:refresh --write\` creates it once it is the current one.` ``
- [ ] **Step 4: Run** the same tests, tsc and lint. Expected: all pass. `grep -rn add_current_year pipeline` finds nothing.
- [ ] **Step 5: Commit** `feat(pipeline): the refresh creates the season it is about to fill`

### Task 4: Reading the latest season's schools

**Files:** Modify `models/teamRegistry/`, `infrastructure/db/TeamRegistryRepository.ts`, `pipeline/cli/scheduled.ts` (`Season`, `createSeason`), and their tests.

**Interfaces:**
- Produces: `interface School { slug: string; name: string }` (in `models/teamRegistry`), `TeamRegistryRepository.getLatestSchools(): Promise<School[]>`, `Season.schools(): Promise<School[]>`.

- [ ] **Step 1: Write the failing tests:** it returns the slug and the team's name of every team of the latest year that has teams, sorted by name; a later year without teams is passed over; no teams at all gives `[]`; more than 1,000 rows are read in full; a database error throws `Failed to fetch the latest schools: ...`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/infrastructure/teamRegistryRepository.test.ts`. Expected: fails, no such method.
- [ ] **Step 3: Implement** with `readAllPages`; `createSeason` passes it through.
- [ ] **Step 4: Run** it again. Expected: pass.
- [ ] **Step 5: Commit** `feat(pipeline): read the latest season's schools`

### Task 5: What the to-do issue should say

**Files:** Create `pipeline/schedule/todo.ts`, `tests/unit/pipeline/schedule/todo.test.ts`; modify `pipeline/schedule/index.ts`.

**Interfaces:**
- Consumes: `School` (Task 4).
- Produces:

```ts
export interface TodoIssue { number: number; body: string; open: boolean }
export type TodoAction =
  | { kind: "none" }
  | { kind: "create"; body: string }
  /** `comment` is set when a school is newly missing a logo. */
  | { kind: "update"; body: string; comment: string | null; reopen: boolean }
  | { kind: "broken"; reason: string };
export function missingLogos(schools: School[], logoSlugs: ReadonlySet<string>): School[];
export function decideTodo(issue: TodoIssue | null, schools: School[], logoSlugs: ReadonlySet<string>): TodoAction;
```

- [ ] **Step 1: Write the failing tests**
  - No issue: `create`, with the spec's exact text: both markers, the hint line, and the two chores. With nothing missing the job's part says `Every school has its logo.`
  - A missing school's line is exactly `` - [ ] San José State: `public/team-logos/san-jos-state.png` `` (Review Focus 5).
  - Unchanged list: `none`, also when the body has `\r\n` line ends (Review Focus 1).
  - A newly missing school: `update` with its line added and a comment that names it and its file; two new ones give one comment.
  - A listed school whose file exists now: its line is ticked and kept, `comment` is null.
  - A ticked school whose file is gone is unticked and counts as newly missing.
  - The owner ticked a missing school, or typed a line between the markers: `update` puts the job's part right, `comment` is null (Review Focus 2).
  - The text before the start marker and after the end marker is identical before and after an update, with `\r\n`, emoji, and a chore that itself looks like a logo line.
  - A start or end marker that is missing, doubled or in the wrong order: `broken`.
  - Closed issue: `none` when nothing is newly missing, else `update` with `reopen: true`. An open one always has `reopen: false`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline/schedule/todo.test.ts`. Expected: fails, no such module.
- [ ] **Step 3: Implement.** The previous list is read from lines matching ``/^- \[( |x|X)\] (.+): `public\/team-logos\/([a-z0-9-]+)\.png`$/`` between the markers. Lines are sorted by name; a listed school that isn't in this season's schools keeps its old name. Compare the job's part with `\r\n` read as `\n`.
- [ ] **Step 4: Run** it again. Expected: pass.
- [ ] **Step 5: Commit** `feat(pipeline): decide what the admin to-do issue says`

### Task 6: The job keeps the to-do issue

**Files:** Modify `pipeline/sources/github/client.ts`, `pipeline/cli/scheduled.ts`, `.github/workflows/team-stats.yml`; test: `tests/unit/pipeline/sources/github/client.test.ts`, `tests/unit/pipeline/cli/scheduled.test.ts`, `tests/unit/config/teamStatsWorkflow.test.ts`.

**Interfaces:**
- Consumes: `decideTodo`, `missingLogos`, `TodoIssue`, `Season.schools`, `loadLogoSlugs`.
- Produces: `TODO_LABEL = "admin-todo"`, `TODO_TITLE = "Admin to-do"`; `GithubClient` gains `findTodo(): Promise<TodoIssue | null>`, `createTodo(body: string): Promise<void>`, `reopenIssue(number: number): Promise<void>`; `ScheduledDeps` gains `logoSlugs: () => ReadonlySet<string>`.

- [ ] **Step 1: Write the failing client tests:** `findTodo` asks for `/issues?state=all&labels=admin-todo&per_page=100`, skips pull requests, prefers an issue that has the start marker, else returns the first, else null; `createTodo` creates the label (422 is fine), then an issue with the title, the label and the owner assigned; `reopenIssue` patches `{ state: "open" }`; the problem issue's requests are unchanged.
- [ ] **Step 2: Write the failing job tests**
  - A morning's `--write` run creates the issue once. The next morning with nothing changed writes nothing.
  - A new school without a file: the update, one comment, and for a closed issue the reopening, in the order reopen, update, comment.
  - `broken`: nothing is written, the log says why, and the run stays green.
  - GitHub fails in `findTodo` or a write: the stats are published, the check-in is still sent, the run returns 1.
  - The database can't be opened: the to-do issue isn't touched and the problem issue is, as today.
  - Without `--write`: prints `Schools without a logo: ...` or `Every school has its logo.` and calls no GitHub method. With `--release`: no to-do call at all.
  - A secret in a school's name is removed from the issue and the comment.
  - The simulated season still ends with the same stats and the same two emails about problems.
- [ ] **Step 3: Write the failing workflow test:** the checkout step has `persist-credentials: false`.
- [ ] **Step 4: Run** `npx vitest run tests/unit/pipeline tests/unit/config`. Expected: the new tests fail.
- [ ] **Step 5: Implement.** `work` also returns the opened `Season`, so the to-do step doesn't open a second one. The step runs after `keepScheduleOn` and before the check-in; its failure sets the exit code to 1 and nothing else.
- [ ] **Step 6: Run** the same tests, tsc, lint, and `actionlint` in Docker on the workflow. Expected: all pass, exit 0.
- [ ] **Step 7: Commit** `feat(pipeline): the job keeps an admin to-do issue`

### Task 7: Docs, rehearsal and the first PR

**Files:** `README.md`, `CLAUDE.md`, `.claude/rules/database.md`, `docs/TEAM-STATS-PIPELINE.md`.

- [ ] **Step 1: Docs.**
  - README "Loading a season": a season creates itself from January 1; a new school works at once; how to add its logo (path, size, limit); what the "Admin to-do" issue is and which part is the owner's.
  - `CLAUDE.md`: `stats:refresh` creates the season.
  - `database.md`: who creates `years` rows, `TeamRegistryRepository.ensureSeason`, logo paths.
  - Roadmap: row 7 (without transition years) "Done (PR pending)"; row 8 gains: delete the old logo folders and bump `loadSnapshotStats` to `v2` in the same PR, retire the cron job once the pipeline has created a season or a rehearsal has shown it, drop `use_flat_team_logos()`; P9 closed.
- [ ] **Step 2: Rehearse** on a throwaway stack (`mm-step7-rehearsal`, ports +1000, `SUPABASE_WORKDIR`; never the existing local database). Expected, in order:
  1. `stats:refresh -- --local --season 2026 --day 2026-03-15 --write` on the empty database publishes, with one `years` row and one rules row.
  2. The same command again: nothing to do, still one of each.
  3. All `team_logo` values match `^/team-logos/[a-z0-9-]+\.png$`.
  4. With `public/team-logos/duke.png` moved away, a run without `--write` names Duke under "Needs attention" and doesn't stop. Put the file back; `git status` is clean.
  Then remove the stack.
- [ ] **Step 3: Full checks:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run e2e`. Expected: all pass; any skip is named in the report.
- [ ] **Step 4: Commit** the docs, write the PR text, and **stop: ask before opening the PR.** Its text says: merge after the January 1 publish has gone well; the next morning's run creates the issue.

### Task 8 (second PR): The database uses the new paths

Start only when the first PR is live and one morning's run has created the issue. Branch `feat/flat-team-logos` from `main`.

**Files:** Create `supabase/migrations/<timestamp>_flat_team_logos.sql` (later than every existing one), `supabase/tests/database/31_flat_team_logos.test.sql`; modify `types/database.ts` (generated), `.claude/rules/database.md`, `docs/TEAM-STATS-PIPELINE.md`.

**Interfaces:** Produces `public.use_flat_team_logos() returns integer` (rows changed), run once by the migration, executable by no client and not by `service_role`; dropped in step 8.

- [ ] **Step 1: Write the failing pgTAP test:** a team with `/team-logos/acc/DukeLogo.png` and one with null both get `/team-logos/<program slug>.png`, also in a year with a published snapshot; a team without a program keeps its value; name, colours, mascot and conference don't change; a second call returns 0 and queues no row in `stats.input_changes`; anon, authenticated and service_role can't execute it.
- [ ] **Step 2: Run** `npx supabase test db` on the throwaway stack. Expected: 31 fails, no such function.
- [ ] **Step 3: Write the migration:** the function (`security invoker`, `set search_path = ''`, `is distinct from` in its `where`), its revokes, then `select public.use_flat_team_logos();`.
- [ ] **Step 4: Run** the DB tests again, then `npm run db:types`, `npm run db:types:check`, tsc and vitest. Expected: all pass.
- [ ] **Step 5: Check the hosted project, read-only:** every program with a team has a file in `public/team-logos/`. Expected: no slug left over.
- [ ] **Step 6: Commit** `feat(db): team logos use the school's own path` and **stop: ask before opening the PR, and again before merging.** Its text says: from this merge on, roll back only to a build that has the flat files.
- [ ] **Step 7: After the merge:** the migrations log says `Applying migration`; a read-only count of `team_logo` values that aren't flat paths gives 0; the logos on the live start-to-bracket screens load.
