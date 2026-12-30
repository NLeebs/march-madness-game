# Team stats pipeline - step 7: new season, team logos, admin to-do

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 7). Builds on step 6's daily job (PR #52). Two PRs (see "Order of work").

## Intent

A new season starts without anyone setting it up. A school that is new to Division I is playable at once and gets its real logo when someone adds the file. The owner has one place that says what is left to do by hand.

## Goals

1. The pipeline creates a season's `years` row and scoring rules itself, so that step 8 can retire `stats.add_current_year()` and its cron job.
2. Every logo is `public/team-logos/<program slug>.png`, whatever the school's conference. The path follows from the slug: no list to maintain.
3. A school without a logo file shows a basketball. It never stops or holds the stats.
4. Le Moyne, New Haven and West Florida get their real logos.
5. A GitHub issue "Admin to-do" lists the schools without a logo, ticks them off by itself, and has a section for the owner's own chores.

## Non-goals

- Roles, an admin page, or anything else in the app for admins (considered and dropped, see "The owner's decisions").
- Marking schools in transition to Division I: they are included already, the CBBD data we read doesn't say who they are, and nothing in the game depends on it. This drops that part of the roadmap row.
- Finding logos automatically.
- Conference logos (`public/conference-logos/`).
- `NUMBER_OF_TEAMS`, the checks, their limits and the transform.
- Deleting the old conference folders and retiring the cron job: step 8.

## Anti-goals

- A broken or missing logo on screen at any moment of the change, also in a game that is already open.
- The job overwriting something the owner wrote in the issue.
- A mistyped `--season` creating a year in production.
- An email every morning for the same missing logo.

## The owner's decisions (2026-12-30)

1. **One flat folder**, named by school.
2. **Option A** below: the slug is the path, and a missing file shows the basketball.
3. **A GitHub issue instead of an admin role and page.** The repository is public, so the issue is too.
4. **Claude finds the three missing logos**, at the same size as the others and compressed.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | The slug is the path; the site serves the basketball when the file is missing | `logos.json` and its loading code go away, and a new school needs no code change. Depends on one new mechanism, proven first. |
| B | Keep `logos.json`, change its 366 paths | No new mechanism, but a new school that isn't in the list stops the stats until someone adds it. |
| C | Supabase Storage | Logos could change without a deploy, but they would count against the free plan and need an upload screen. |

For the to-do list, an admin page was the alternative: a role table, server checks, a page and its tests to show a list that GitHub can hold, and it couldn't track chores outside the app.

## Logos

**Files.** All 363 existing logos are copied to `public/team-logos/<slug>.png`, matched through today's `logos.json`. The old folders stay until step 8. The three new ones replace the placeholder files of the same name. They are ready in `.superpowers/sdd/step7-logos/` (git-ignored; from ESPN's public logo files, trimmed, at most 231 px on the long side, centred on a transparent 250x250 canvas, 7 to 11 KB).

**The basketball.** `placeholder-logo.png` moves from `pipeline/config/` to `public/placeholder-team-logo.png`. A rewrite in `next.config.js` serves it for `/team-logos/<anything>.png` when no such file exists. It must be a rewrite that applies after static files are checked, so it can never hide a real logo.

**Proven first.** Logos are shown through `next/image`, whose optimizer fetches the file itself. Before anything else is built, check that a missing logo gives the basketball through `/_next/image`, both with `next start` and on a Vercel preview, and that an existing one is unchanged. If the optimizer doesn't follow the rewrite, one shared `TeamLogo` component that switches to the basketball on a load error replaces the rewrite; the rest of the design stays.

A logo added later can take a few hours to replace a cached basketball. That is fine.

**The pipeline.**
- For an open season the planner gives every team `/team-logos/<slug>.png`. It no longer reads `logos.json` or earlier seasons' logos; both go, with their code.
- The issue "no logo" goes away, because a path always exists. "Placeholder logo" becomes "no logo file": the slug has no file in `public/team-logos/`. It is a note in the report, never a stop or a hold.
- The file check compares exact names from a directory listing, because Windows ignores letter case and the deployed site doesn't.
- `checkOverrideSlugs` accepts a slug that has a logo file, where it accepted one in `logos.json` (Le Moyne's colours, in seasons it didn't play).
- A frozen season's rows are not touched by the pipeline, as today.

**The database** (second PR). A migration sets `teams.team_logo` to the new path for every team of every season with a linked program, only where it differs. It changes no other column. It goes past the freeze on purpose: the picture is the same, only its address changes. It causes one full stats rebuild, which is expected. It works with the app that is live at that moment, because the new files are already deployed.

**Caches.** `loadSnapshotStats` may keep serving old paths after the migration. That is harmless while the old files exist. Step 8 bumps its `v1` key in the same PR that deletes the folders; this goes on step 8's roadmap row.

**A test** checks every file in the flat folder: a PNG of 250x250 under 20 KB, named like a slug; and every program of 2026 plus the three new ones has a file.

## Creating the season

- A run with `--write` creates the `years` row and its `tournament_scoring_rules` row when they are missing. It does so after all stops have passed and before the team sync, so a stopped run creates no season.
- **Only the current season**: the season of the last finished US day, by the job's own rule (it turns to 2027 on January 1 at 10:00 UTC). Any other year without a row is refused as today, before any CBBD call. The message names the rule, not the cron job. A local database accepts any season, as today; that is the only difference.
- **Hosted and local runs use the same code** for this. It moves out of `ensureLocalReference`, which keeps adding the other reference rows (conferences, programs, rounds and points) before planning, on a local database only. So the rehearsal proves the code production will use: on the hosted project it first creates a year on January 1, 2028, because the cron job makes 2027's.
- Both inserts leave existing rows alone, so the pipeline and the cron job agree whichever comes first. A run that finds the year but not the rules adds the rules.
- A failure between the two, or after them, is an ordinary "failed" outcome, retried the next morning. A year without a published snapshot is listed nowhere.
- The rules text has one source for hosted and local runs, equal to the text in `stats.add_current_year()`; a test compares them until step 8.
- `stats:sync-teams --write` keeps refusing a season without a row: creating it belongs to the refresh.
- The December check no longer says that `--write` would be refused for a missing row; it says the season is created from January 1.
- No migration: `service_role` already has the rights.

## The "Admin to-do" issue

One issue with its own label, `admin-todo`, assigned to the owner. It stays open; it is separate from "Team stats job needs attention", which keeps meaning that something is wrong.

```
<!-- admin-todo: start (the job rewrites this part) -->
## Team logos
- [x] Le Moyne: `public/team-logos/le-moyne.png`
- [ ] Some College: `public/team-logos/some-college.png`

Add a 250x250 PNG with a transparent background, under 20 KB, and merge it to main.
<!-- admin-todo: end -->

## My chores
- [ ] Create and test the alert rule for `team-stats-job` in Sentry (steps in PR #52)
- [ ] Renew the GitHub secret `SUPABASE_ACCESS_TOKEN` before it expires (within a year of November 2026; same permissions, see `.claude/rules/database.md`)
```

- **When:** the last step of every morning's run with `--write` that isn't a release. *Check only* prints the list of missing logos and doesn't read or touch the issue.
- **What is listed:** the teams of the latest season that has teams, whose slug has no logo file. A new school therefore appears on the morning after the season's first save at the latest. Before that, the December check's report names it.
- **Ticking off:** a listed school that has a file now is ticked and stays in the list. Whether a line is ticked follows from the file, not from what someone clicked. With nothing listed, the section says "Every school has its logo."
- **The owner's part:** everything outside the two markers is kept exactly as it is. The chores above are written once, when the job creates the issue. If a marker is missing or doubled, the job changes nothing and says so in its log.
- **Writes** happen only when the job's part changes, right after reading the text, so an edit by the owner at the same moment is very unlikely to be lost.
- **Emails:** a newly missing logo adds one comment. Ticking off adds none.
- **Closed by the owner:** the job reopens it only when a school is missing a logo that wasn't listed before. It never creates a second issue while one with the label exists, open or closed.
- **If GitHub fails here**, the stats and the Sentry check-in are not affected: the check-in is still sent. The run ends red, because nothing else would tell the owner.
- **If the database is down**, the job skips this step; the problem issue already covers it.
- The issue's text goes through the same removal of secrets as the other one.

The workflow's rights are enough (`issues: write`). Its checkout gets `persist-credentials: false`, the minor left open in step 6.

## Order of work

1. **First PR**, merged after the January 1 publish has gone well, so that this change can't disturb it: the proof of the basketball, flat files, three logos, planner, creating the season, the issue, docs.
2. **Second PR**, once the first is live: the migration, with a pgTAP test. It deploys to production on merge, so the merge needs the owner's go-ahead.
3. **Step 8** deletes the old folders, bumps the cache key and retires the cron job.

**Undoing it:** until the second PR merges, the first can be reverted or rolled back in Vercel, because the database still points at the old files. From then on the flat files and the basketball have to stay: roll back only to a build that has them, and revert only the pipeline and issue code. The second PR's description says so. No reverse migration is prepared, because the old files' addresses have no further use.

## Testing

- Unit tests first, for: the path and missing-file rules, the current-season guard (December 31, January 1 before and after 10:00 UTC, a typo), the two inserts and a half-done earlier run, and every rule of the issue above, including text around the markers kept byte for byte.
- E2E: a team without a logo file shows the basketball (the image has loaded, not only the address). The league fixture moves to a flat path. The check is seen to fail without the rewrite.
- A rehearsal on a throwaway local stack: a season with no `years` row is created, synced and published; then a school's logo file is taken away and put back.
- On the preview: both kinds of logo load through `/_next/image`.
- Before the second PR merges: a read-only check that every hosted program with a team has a flat file, so that the migration turns no logo into a basketball.
- After the second PR: a read-only count of `team_logo` values that aren't flat paths gives 0.
- No hosted writes from a laptop.

## Docs in the first PR

README (new school, new season, the to-do issue), `CLAUDE.md`, `.claude/rules/database.md` (who creates years; logo paths), the roadmap (row 7, additions to row 8, P9). Second PR: the roadmap's PR numbers.

## Left to the builder

File and function names, how the rules text is shared, the wording of messages, and the form of the rewrite.
