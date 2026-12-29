# Team stats pipeline - step 5: one command from CBBD to the game

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 5). Builds on step 2 (team sync, PR #48), step 3 (transform, PR #50) and step 4 (CBBD numbers signed off, 2026-12-29). One branch (`feat/team-stats-step5`), one PR, which also carries step 4's record.

## Intent

The owner loads or refreshes a season's team stats with one command, and step 6 can later run the same command every week with no one at the keyboard. A bad run never reaches players: they keep the last good stats.

## Goals

1. `stats:refresh --season N`: sync the teams, fetch games and box scores, build the stats, check them, save a draft, publish it if every check passes, and print a report.
2. `stats:report` shows a season's snapshots or one snapshot's report; `stats:publish` releases a held draft.
3. A few games with late box scores don't block a run.
4. The same command loads an empty local database, so development doesn't need the hosted project.
5. 2027 can be published: today three of its teams have no logo and one has no colour, and the game refuses a whole season if one team lacks either.

## Non-goals

- The schedule, GitHub Actions, Selection Sunday dates, `years.playable_from`, the "stats as of" label (step 6). Creating a hosted `years` row (step 7; the January 1 cron does it for 2027). Moving existing logos (step 7).
- Regenerating 2023-2026 on the hosted project. Those years are final.
- Any hosted write in this PR. The first 2027 load is a separate step, with the owner's OK.
- Game-engine, UI or database-function changes. No migration is needed.

## Anti-goals

- A check that fails most weeks: the owner would learn to publish without looking.
- A write before all the source data has been fetched and checked (one local-only exception: the reference rows, see "Local database").

## The owner's decisions (2026-12-29)

1. **Late box scores: skip the game.** It is left out, listed in the report, and picked up by the next run. More than 1% of games missing holds the draft. The final run allows none.
2. **Hold limits:** a league average moving more than 0.01 (percentages) or 0.5 (possessions) since the last snapshot, or fewer games than last time. Big changes of single teams are only listed.
3. **Approach A** (below).

Measured by replaying 2026 week by week, January 1 to March 16: the largest weekly move of a league average was 0.0023 for a percentage and 0.18 for possessions; of a single team, 0.053, 2.2 possessions and 79 RPI places.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | One command; everything is fetched, computed and checked before the first write | Bad data changes nothing; a dry run prints the real report; no migration. The three writes are separate, so a dropped connection can leave an unpublished draft: harmless, and a re-run repairs it. |
| B | A command per stage, passing files | Inspect one stage at a time, but more commands and a risk of loading a stale file. The daily cache already makes same-day re-runs free. |
| C | Checks inside the database's publish function | Nothing could publish unchecked, but every limit change is a production migration, and releasing a held draft needs a bypass. |

## Commands

```
npm run stats:refresh -- --season 2027 [--day 2027-01-03] [--final] [--draft-only] [--refresh] <target>
npm run stats:report  -- (--season 2027 | --snapshot <id>) [--local]
npm run stats:publish -- --snapshot <id> [--final] <target>
<target> = [--local] [--write] [--confirm-project <ref>]    as in stats:sync-teams
```

- Without `--write`, `stats:refresh` and `stats:publish` change nothing and say what they would do. Target rules are step 2's (`pipeline/cli/target.ts`).
- `--day` is the last US day that counts. Games starting up to 10:00 UTC the next day belong to it (step 3's cutoff), so `until` is a fixed value per day and same-day re-runs come from the cache. Default: the last day that is over by that rule. A day that isn't over yet is refused. The day is the snapshot's `as_of`.
- `--final` publishes the season's final snapshot and applies the stricter rule for missing games.
- `--draft-only` saves the draft and never publishes, for a first look at a new season.
- `--refresh` fetches again instead of using the day's cache.
- **Exit codes:** 0 published, nothing to do, a draft saved as asked, or a dry run that would publish; 2 the draft is held (or would be, in a dry run); 1 the run stopped, or a dry run that `--write` would refuse.

## The run

1. Read our side: year, frozen or not, programs, conferences, teams, the season's snapshots.
2. **Refuse** `--write` when the season has no `years` row or already has a final snapshot. Also when the live snapshot is of a later day, unless `--draft-only`. A dry run still runs every check, then says that `--write` would be refused and why. On a local database a missing `years` row is no refusal: `--write` adds it.
3. Fetch from CBBD: teams, conferences, games, box scores (about 12 calls for a full season; the 200-call guard is unchanged).
4. Plan the team sync (`planSeason`, unchanged behaviour) and build the stats (`buildTeamSeasonStats`).
5. Run the checks. Any **stop** ends the run here, before any write, with every problem listed.
6. With `--write`: apply the team sync if it has changes; read the season's teams again for their ids; match stats to teams through `programs.cbbd_team_id`; `ingest_team_stat_snapshot`; then, if nothing holds the draft and `--draft-only` is absent, `publish_team_stat_snapshot`.
7. Print the report: always, also when a write fails, saying which writes went through.

If the live snapshot is a CBBD one with the same `as_of` and identical stats, and `--final` is absent, there is nothing to do and nothing is written. `--final` always writes.

Never run two refreshes, or a sync and a publish, of the same season at once (step 2's rule). Step 6 enforces it for scheduled runs.

## Late box scores (a change to step 3's transform)

A final game is **left out of everything** (stats and ranks, so both describe the same games) when, for either team, its box score is absent, incomplete, or more than 5 points off the final score, or when the game itself has no score yet. They are found before the ranks are computed. `buildTeamSeasonStats` returns these games with their teams, date and reason instead of throwing.

Contradictions still stop the run: a game listed twice, tied, with two box scores for one team, or with a box score against another opponent.

*Missing games* = games left out + games that should have started but aren't final (`gamesNotFinal`). Postponed and cancelled games have their own status and don't count. In 2026 there were 0 missing games after the season.

## Checks

**Stops** (no write; can't be overridden, because the snapshot would be wrong or break the game):
- the transform's or the team sync's own errors;
- a value outside the database's ranges;
- a team that would have no logo, mascot or primary colour after the sync;
- a `teams` row of the season that CBBD doesn't list, or a CBBD team with no row in a frozen season: publishing needs exactly one line of stats per team.

**Holds** (the draft is saved, not published; the owner can release it with `stats:publish`):
- missing games above 1% of all games that should count (missing + counted); with `--final`, any;
- fewer counted games than the last snapshot;
- a league average (mean over the teams in both snapshots) moved more than 0.01 for a percentage or 0.5 for possessions;
- a team with fewer than 5 counted games (the 2026 minimum on January 1 was 8).

*The last snapshot* is the season's latest published one with `source = 'cbbd'`. When there is none, the two comparisons are replaced by one against 2026's CBBD league averages, kept as constants measured from step 3's recordings through January 1: hold when a percentage is more than 0.03 off or possessions more than 3. All limits live in one file with the measurements behind them.

**Notes** (report only): the 10 biggest single-team changes per kind of stat (percentages, possessions, each rank); games left out; box scores without possessions; the sync's own notes.

## Report

Markdown, printed locally and later used as step 6's job summary. In order: the outcome in one line (published, held and why, stopped and why, nothing to do, dry run); target, season, day, snapshot id; checks, passed and failed, with numbers; missing games; biggest changes; the team-sync report (existing `renderSyncReport` sections); API calls used and left. A held draft's report ends with the exact `stats:publish` command.

The check results and counts (including `gamesCounted`) are saved in the snapshot's `checks` column, so `stats:report --snapshot` can print them later from the database. `stats:report --season` lists the season's snapshots: day, status, final or not, games counted, held for what. Snapshots without these details (2023-2026) are listed without them.

`stats:publish` prints the snapshot's report first. It refuses an unknown or already published snapshot, a draft older than the season's live snapshot (`as_of`), and a season that has a final one. With `--final` it also refuses a draft with missing games that was not held for them (it was checked against the 1% limit only), or whose stored checks can't be read: make a new draft with `stats:refresh --final`. Publishing by hand is the override for holds, and only for holds.

## Logos and colours for new teams (brought forward from step 7)

The 2027 dry run showed Le Moyne, New Haven and West Florida without a logo and Le Moyne without a primary colour.

- **`pipeline/config/logos.json`:** program slug -> logo path, for every program, seeded from the hosted 2026 rows. The planner uses it when a program has no stored logo from this or an earlier season. A test checks every path has its file under `public/`.
- **The three new programs** get `/team-logos/<slug>.png` (step 7's naming), all starting as copies of one neutral basketball image, 250 x 250 like the others. Adding a real logo later means replacing that file: no database change, even once the season is frozen. The report lists teams still on the placeholder image.
- **Le Moyne's colours** go in `colour-overrides.json`: its official colours are PMS 349 green and 872 gold, for which it publishes no hex, so the usual conversions are used: `#046a38`, `#85714d`. Overrides must also apply to a program that the same run creates. Today they only apply to existing ones, and an override for a slug that isn't ours stops the sync (`planSeason`); it must stop only when the slug is neither one of our programs, nor a team in CBBD's season, nor in `logos.json` (a season from before the school joined).

## Local database

`stats:refresh --local --write` first adds the reference rows a fresh local stack lacks, each only when absent: conferences (key, name, power conference or not, logo), programs (slug, name, CBBD id), rounds and their points, the season's `years` row and its `tournament_scoring_rules` row. They come from `pipeline/config/local-reference.json`, exported once from the hosted project (public data only). These rows go in before the checks, because planning needs them: a stated exception to "no write before the checks", for a local database only. This code path takes the resolved target and refuses anything but a local one. A local dry run on an empty database stops and says to run it with `--write` first.

It isn't a `supabase/seed.sql`, because the database tests rely on empty tables after `supabase db start`.

After `npx supabase start` and `npm run stats:refresh -- --local --season 2026 --day 2026-03-15 --write`, the app pointed at the local stack plays a full 2026 game and saves the bracket.

## Code

```
pipeline/cli/        refresh.ts, report.ts, publish.ts; target.ts shared by all four commands
pipeline/checks/     pure: stops, holds, notes; limits.ts
pipeline/load/       draft payload and id matching (pure); localReference.ts
pipeline/report/     renderRefreshReport.ts next to renderSyncReport.ts
infrastructure/db/   TeamStatSnapshotRepository (service role, pipeline only, never imported by the app)
```

`syncTeams.ts` and `refresh.ts` share the read-and-plan part; `stats:sync-teams` keeps its behaviour. The new repository joins the service-role list in `.claude/rules/database.md`, `CLAUDE.md` and `repositoryClients.test.ts`.

## Tests

- **Unit, written first:** each stop, hold and note at its limit; day-to-`until` and the default day around 10:00 UTC and month ends; the late-box-score rule; matching by CBBD id; report text; flags; exit codes.
- **The command with fake repository and client:** nothing is written when anything stops, or in a dry run; write order; a failure at each write and what the report says; held, draft-only, final and nothing-to-do runs.
- **2026 replay.** The full recordings are git-ignored (23 MB of box scores), so the replay itself is a one-time local run with its results in the PR: weekly runs from January 1 pass every hold, and the same weeks with 2% of box scores removed are held. Its weekly league averages and game counts are committed as a small fixture, and a test in CI checks that no normal 2026 week would be held, so a later change to the limits can't break the first anti-goal unnoticed.
- **Rehearsal** on a throwaway local stack (its own project id and ports; the owner's existing local database is not touched): empty database to a playable 2026, a re-run that does nothing, a held draft released by hand. Then one game played in the browser against it.
- **Hosted, read-only:** `stats:refresh --season 2026` as a dry run (about 12 calls). It is expected to report the final snapshot and the two CBBD-only teams, and stop. The 2027 dry run too, once more, to confirm that no team lacks a logo or colour (about 12 calls).

## Docs in this PR

- README: "Loading a season" section, the new scripts, local development without the hosted project.
- `CLAUDE.md` commands; `.claude/rules/database.md`: repository list, the local-database sentence, the `checks` contents.
- Roadmap: step 5 done, the parts of step 7 brought forward, "how soon a final game gets its box score" answered by decision 1. For step 6: the default day means Sunday's games are complete from 10:00 UTC on Monday, so a scheduled run should start after that.

## Things to know before the first 2027 load

- **Publishing makes 2027 playable at once** (the year list is cached for up to an hour), before step 6 adds the "stats as of" label.
- **It freezes 2027's names, colours and conferences.** `--draft-only` lets the owner look first.

## Left to the builder

Module internals, names, report wording, the placeholder image's look, how the reference file is exported.
