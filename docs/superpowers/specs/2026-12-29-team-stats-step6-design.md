# Team stats pipeline - step 6: the weekly run

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 6). Builds on step 5's `stats:refresh` (PR #51). One branch (`feat/team-stats-step6`), one PR.

## Intent

During the season the team stats refresh themselves every week with no one at the keyboard: from the first 2027 load to the final snapshot after Selection Sunday. The owner hears about it only when something needs them. Players see how current an unfinished season's stats are.

## Goals

1. A GitHub Actions job publishes the stats of December 31, of every Sunday until Selection Sunday, and of Selection Sunday itself as the season's final snapshot.
2. A failed, held or skipped run is tried again the next morning, without anyone asking.
3. A problem that lasts becomes one GitHub issue that says what is wrong and what to do, and closes itself when it is over.
4. A held draft can be released from GitHub, without a laptop.
5. The Start screen and the dashboard open on the last complete season. An unfinished one is listed as "2027 (stats as of Jan 3)".
6. Outside the season, a monthly read-only check notices when CBBD's API changes.

## Non-goals

- Changing the checks, limits, transform or `stats:refresh`'s own behaviour.
- Creating the hosted `years` row (the January 1 cron does it; step 7).
- Snapshot pruning: about a dozen small snapshots a season.
- Any migration. `years.playable_from` from the roadmap is dropped: a year is listed only once it has a published snapshot, and the job publishes none before January 1.

## Anti-goals

- More than one refresh a week when nothing went wrong: a morning with nothing due makes no CBBD call.
- An email every morning for the same problem.
- Bad stats published because no one was watching. Everything step 5 holds or stops stays held or stopped.
- A secret in a public log, job summary or issue.

## The owner's decisions (2026-12-29)

1. **Everything in one PR**; 2027 opening a little after January 1 is fine.
2. **Everything automatic**, the first 2027 load included. Merging the PR and adding the secrets is the go-ahead for the job to publish to production, which makes 2027 playable and freezes its team names, colours and conferences. No separate OK is needed.
3. **Approach A.**
4. From earlier: weekly, not nightly; the final snapshot allows no missing games; the Start screen defaults to the last complete season.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Wake up every morning, do only what is due | Repairs itself: retries, late merges and dropped runs need no special case. Needs a small "what is due" module, and about 12 CBBD calls per retry. |
| B | Fixed dates in the workflow file | Least code, but GitHub can delay or drop scheduled runs, a missed or held run waits a week, and Selection Sunday needs its own retry. |
| C | Supabase or Vercel triggers GitHub | Never switched off for inactivity, but needs a token someone must renew and a second system to watch. |

## What is due

A pure function of the time and the season's snapshots. Days are US days as in `pipeline/cli/seasonDay.ts`: a day is over at 10:00 UTC the next morning.

- `D` = the last finished day. The **season** is the year of the day after `D`, so it turns to 2027 on January 1 at 10:00 UTC.
- **Selection Sunday** = the Sunday before the third Thursday of March. Checked against 2022-2026 (Mar 13, 12, 17, 16, 15); 2027 gives March 14.
- **The due day** is Selection Sunday once `D` has reached it, and it is due as *final*. Before that it is the latest of December 31 and the Sundays after it that is not later than `D`.
- **It is done** when the season has a published CBBD snapshot of that day or later; for the final, when the season has a final snapshot of any source. Drafts don't count.
- After Selection Sunday the final stays due until it exists, however long that takes. If a manual refresh has published a later day by then, the final is due for that day instead: step 5 refuses stats older than the live ones. It counts the same games, because only regular season games count.

Only the latest due day matters: missed weeks are not made up, because each snapshot covers the whole season so far.

## The job

One command, `npm run stats:scheduled` (hosted only, same target rules and `--confirm-project` as the others; a dry run without `--write`):

1. Work out what is due, from the database. A missing `years` row counts as nothing published, so the refresh runs and reports it.
2. Due: run step 5's refresh in-process (`runRefresh`) with that season, day and `--final` where it applies. Retries use the same day, so a held or half-finished draft of that day is replaced.
3. Nothing due: stop, without a CBBD call. From April to December, on the 5th of the month or while an issue about the off-season check is open, run that check instead (below).
4. If it can't tell what is due (a secret missing or rejected, Supabase unreachable), that is itself the problem to report.
5. Write the report to the job summary, and open, update or close the issue.

**Schedule:** every day of the year at 11:17 UTC. A morning with nothing to do takes one database read, and a final that is still missing in April keeps being retried daily. 11:17 is after the 10:00 end of the day, and off the full hour, when GitHub is busiest.

**CBBD calls:** about 12 for a run that does something. The worst case, a problem on every day of a month, is about 370 of the 1,000; the 200-call guard stays.

**By hand:** "Run workflow" on GitHub offers three actions:
- *Run what is due*: the same as the schedule.
- *Check only*: the same without writing. It never touches the issue.
- *Release a held draft*: takes the snapshot id from the issue and runs step 5's `stats:publish` with all its refusals. It passes `--final` when the draft's day is that season's Selection Sunday or later. Afterwards it works out again what is due, and closes the issue only if nothing is.

Only one run at a time (a concurrency group without cancelling), which enforces step 5's rule against overlapping writes.

## The issue

- One issue with its own label (`team-stats-job`), assigned to the owner so that GitHub sends an email. At most one is open.
- **When it opens:** a due day that is still not published on its *second* morning or later. The first morning only leaves the report in the job summary, because most problems (late box scores, CBBD down) clear by themselves. A failed off-season check, or a run that can't tell what is due, opens it at once. The issue code therefore works without the other secrets or the database.
- **What it says:** what is wrong in one line; what the owner can do (wait, release this snapshot id with the button, or fix what the report names); the report; a link to the run. The body is rewritten on every failing run, which sends no email. A comment, which does, is added only when another due day has the problem too, on that day's second morning. The issue records which day it is about.
- **Draft ids:** each retry of a held day replaces its draft, so the id changes every morning. The issue always shows the current one and says to use that, not the one in the email. An old id is refused harmlessly.
- **When it closes:** when nothing is due any more or the off-season check passes, with a comment saying what was published. Also when the owner fixed it by hand.
- **Secrets:** the values of the job's secrets are removed from the text before it is sent (GitHub masks logs, not issues). Text over GitHub's length limit is cut, with the link to the full report.

**Red or green:** a run ends green when it did its work or when the problem is reported in the job summary or issue, so GitHub's own failure email doesn't come on top of the issue every day. It ends red only when it couldn't report: the command didn't start (for example `npm ci` failed) or the issue couldn't be written.

## Outside the season

- **Monthly check** (the 5th, then daily while it fails), read-only, no database writes: fetch the last complete season's teams, conferences, games and box scores and build its stats, so a changed API shows up months before January.
- **In December** it dry-runs the coming season instead, to find a new school without a logo or colour before January 1. Only *stops* count as a problem there; holds and the missing `years` row are expected.
- **Staying switched on:** GitHub disables schedules in a public repository after 60 days without activity, and doesn't say exactly what counts. Every scheduled run therefore re-enables its own workflow through GitHub's API, which community tools use to restart that clock. This can't be proven before a quiet spell of 60 days, so the alarm below watches it.

## The outside alarm (owner, 2026-12-29)

If the job stops running, nothing inside it can say so. Sentry, which already receives the crash reports, watches from outside:

- At the end of every scheduled or *Run what is due* run that could report its result, the job sends one check-in to a Sentry cron monitor, `team-stats-job`. The check-in carries the monitor's settings (daily at 11:17 UTC, 12 hours' grace, alert after 2 misses in a row), so the monitor creates itself.
- After two missed days Sentry opens an issue and emails the owner. This covers a disabled schedule, dropped runs and a job that breaks before it can report. Sentry's docs say notifications need an alert rule, so the owner sets one up once, and a test alert proves the email arrives before we rely on it.
- The free plan includes one monitor. The DSN is a plain environment variable, `SENTRY_DSN`, on the GitHub environment (it isn't a secret: the browser has it).
- A check-in that fails, or a missing DSN, is a line in the report and never fails the run.

## The app

- `getYears` also returns, per year, whether it is complete (it has a final snapshot) and the day of the snapshot the game uses. The latter must be picked the same way as `getLatestPublishedSnapshotId` (last published). No RLS change: clients can already read published snapshots.
- **Default year:** the newest complete one, or the newest if none is complete. The Start screen and the dashboard share this rule. A year already chosen or in play still wins. When the final 2027 snapshot is published, 2027 becomes the default by itself.
- **Label:** "2027 (stats as of Jan 3)" for an unfinished year, "2026" for a complete one, in both year lists. The date must not shift with the player's time zone. The Start screen's select is too narrow for it today and must fit on a phone.
- **Caching:** `/api/years` keeps its one-hour cache under a new cache key, because entries stored by the old version lack the new fields and outlive a deploy. `stale-while-revalidate` goes from a day to an hour, so the label is at most a few hours behind the stats. The latest-snapshot lookup stays uncached (it costs about 0.1 s): caching it would delay new stats.

## Security

- `CBBD_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` live in a GitHub environment, `team-stats`, limited to `main`. Only the step that runs the command gets them, not `npm ci`.
- The project URL and ref are public already and go in the workflow file.
- The workflow's token may write issues and actions (to re-enable itself) and read the code; nothing else. Inputs reach the command as environment variables, never pasted into a shell line.

## Code

```
.github/workflows/team-stats.yml   schedule, buttons, permissions; no logic beyond choosing the command
pipeline/schedule/                 pure: Selection Sunday, what is due, what the issue should become
pipeline/cli/scheduled.ts          the command; reuses runRefresh and runPublish
pipeline/sources/github            the few issue and workflow calls
pipeline/sources/sentry            the check-in
```

## Tests

- **Unit, first:** Selection Sunday 2022-2028; what is due around January 1 10:00 UTC, on Sundays and Mondays, on and after Selection Sunday, after a late merge, with drafts only, with a manual snapshot of a later day; every issue transition (first morning, second, same problem again, next due day, solved, solved by hand); secrets removed; long reports cut.
- **The command with fakes:** nothing due makes no CBBD call and no write; a season simulated morning by morning from January 1 to March 31, with a held week, a dropped run and a missing box score on Selection Sunday, ends with the expected snapshots and at most one open issue; check-only writes nothing anywhere.
- **App:** `getYears`, the default year and the label (several time zones), Start screen and dashboard; one e2e check with an unfinished year in the fake backend, at phone width.
- **Rehearsal** on a throwaway local stack, through the command's own code with a fixed clock: an empty 2026 season, one weekly run, one that finds nothing due, one held and released.
- **After the merge** (a workflow can't be started from GitHub before it is on `main`): *Check only* once, then watch the first scheduled run. Then the Sentry alert rule and a test alert.

## The owner's part, before the merge

Create the `team-stats` environment with the two secrets and `SENTRY_DSN`, limited to `main`. The PR text gives the exact clicks. If they are missing, the job opens the issue and says so.

## Docs in this PR

README ("Loading a season": the job, the issue, the buttons), `CLAUDE.md` commands and environment, `.claude/rules/database.md` where it describes who writes snapshots, and the roadmap: step 6 done, `playable_from` dropped, schedule questions answered.

## Left to the builder

Names, module internals, how `runRefresh` hands its structured outcome to the command (its exit code alone doesn't tell stopped from failed; `stats:refresh` must not change), wording of the report and the issue, how the report reaches the job summary, how the off-season check reuses the existing fetch and transform code.
