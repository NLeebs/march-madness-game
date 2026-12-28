# Team stats pipeline - step 3: from CBBD data to our 16 stats

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 3). Builds on step 2 (PR #48: CBBD client, team registry). One branch (`feat/team-stats-step3`), one PR.

## Intent

Turn CollegeBasketballData.com (CBBD) data into the 12 numbers and 2 ranks `playGame` reads for every Division I team. Pure functions, tested on recorded 2026 data. Players see nothing new: nothing is loaded or published until step 5, after step 4's parity check.

## Goals

1. Two client methods that fetch a season's games and team box scores completely, across pages, within the call budget.
2. Pure functions: box scores -> 12 stats; game results -> RPI and schedule strength ranks. Division I games only, regular season and conference tournaments, up to a given moment.
3. Bad or incomplete source data stops the transform with a clear message; it never yields a wrong number silently.
4. Tests never call CBBD.

## Non-goals

- The parity report and sign-off (step 4); loading, publishing, `stats:refresh`, drift checks (step 5); the scheduled weekly job and the Selection Sunday date (step 6).
- Any CLI command, database change, app change or game-engine change. No hosted write.

## Anti-goals

- Matching TeamRankings by tuning constants. The owner chose the source's own numbers where they differ (below).
- A season cut short without anyone noticing.

## Facts this rests on (checked 2026-12-28 with 12 CBBD calls; responses in `.superpowers/sdd/2026-12-28-team-stats-step3/recorded/`, git-ignored)

- `/games`, `/games/teams`, `/games/players` and `/stats/team/season` all work on the free key.
- **Paging.** `/games` returns at most 3,000 games, `/games/teams` at most 3,000 rows (one row per team per game, so 1,500 games), both ordered by `startDate`, with no sign that a response was cut. `startDateRange` is inclusive, so the next page starts at the last row's `startDate` and duplicates are dropped. A page can end in the middle of a game. 2026 takes 3 pages of games and 5 of box scores. The documented limits can't be trusted: `/games/players` returns 1,000 rows.
- **2026 contents:** 6,318 games, 6,213 of them `regular`. 551 regular games have a non-Division I team; none has two. Every `final` game has box-score rows, points and a winner. 4 cancelled and 14 postponed games have rows with null stats and 0 points.
- **Window.** Conference tournament games are `seasonType: "regular"`, with `gameType: "TRNMNT"` (as are November events). The last is on Selection Sunday (2026-03-15T19:30Z). NIT and NCAA games are `postseason`, from 2026-03-17.
- **Division I.** Teams missing from `/teams?season=N` are exactly those with a null conference in `/games`.
- **Neutral sites:** `neutralSite`. A "home" team is still named for those games.
- **Percentages** are on a 0-100 scale, rounded to one decimal. Raw made and attempted counts are given.
- **Season totals include non-Division I games.** `/stats/team/season` equals the sum of the box scores exactly. Counting those games moves two-point percentage by up to 0.035 for one team.
- **Team rebounds.** `rebounds.offensive` and `.defensive` include rebounds credited to no player: 1.68 offensive and 1.68 defensive per team per game on average, over 1,670 team box scores in November and February.
- **`possessions`** is a whole number per team per game (47 to 101), of undocumented origin. It is missing in 56 of 11,294 final Division I rows (28 games, at most 2 per team).

First comparison with the published 2026 TeamRankings numbers, Division I games through March 8 (best-fitting cutoff, `until` = `2026-03-09T10:00:00.000Z`):

| Stat | Mean difference per team | Worst team |
|---|---|---|
| Shooting percentages, two-point attempt share | 0.0003-0.0006 | 0.006 |
| Turnovers and fouls per play, free throws weighted 0.475 (0.44: 0.0013-0.0025) | 0.0005-0.0008 | 0.004 |
| Rebound percentages | 0.021 | 0.046 |
| Possessions | 2.1 lower | 3.5 lower |
| RPI rank | Spearman 0.9998 | 12 places |
| Schedule strength rank | Spearman 0.936 | 154 places |

## The owner's decisions (2026-12-28)

1. **Box scores, not season totals**, so that only Division I games count.
2. **Team rebounds count in full.** They are part of the game and the team should get credit for them. Offensive rebound percentages are about 0.02 higher than TeamRankings', defensive ones about 0.02 lower.
3. **CBBD's own `possessions`, as is.** Games where it is missing are skipped.

Expected effect, from simulating 200,000 games on the 2026 stats with every team shifted by the average differences: 61.9 points per team instead of 63.9, favourite wins 63.6% (63.8%), average margin 11.6 (11.8), overtime 2.9% (2.8%). Step 4 measures it on the real CBBD numbers. Decisions 2 and 3 miss step 4's starting targets on purpose; step 4 treats them as accepted, not as defects.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen by the owner)** | Sum `/games/teams` over Division I games | 5 pages for a full season. Same games as RPI. |
| B | `/stats/team/season`, as the roadmap drafted | 1 call, but non-Division I games can't be removed. |
| C | A, plus `/games/players` to leave out team rebounds | About 13 more calls per load (roughly 700 a month with the nightly runs planned then). Not needed after decision 2. |

For possessions, a formula (`FGA + 0.475 x FTA + TO - OREB + 1.7`) would match TeamRankings within 0.3 a game and keep scoring level. The owner preferred the source's number.

## Design

### Layout

```
pipeline/sources/cbbd/   client.ts + schemas.ts: games(season, until), teamBoxScores(season, until)
pipeline/transform/      pure, no I/O:
  selectGames.ts           the games that count
  boxScoreStats.ts         box scores -> 12 stats
  rpi.ts                   games -> RPI and schedule strength values and ranks
  buildTeamSeasonStats.ts  puts them together, rounds, checks
  index.ts
tests/unit/pipeline/transform/, tests/fixtures/cbbd/
```

### Client: paged requests

- `games(season, until)` and `teamBoxScores(season, until)` return the whole list, without duplicates, ordered as received. `until` is an ISO timestamp sent as `endDateRange`, so a January run doesn't page through the rest of the schedule.
- **Loop:** fetch a page; keep rows not seen yet (key: `id` for games, `gameId` + `teamId` for box scores); fetch again from the last row's `startDate`; stop when a page brings nothing new. This costs one small extra call per list, and doesn't depend on knowing the page size, so a lowered limit can't cut a season short.
- **Guards:** a page that brings nothing new but whose rows all share the starting `startDate`, and number 1,000 or more, fails (the cursor can't advance). More than 20 pages fails.
- **Budget and cache:** each page is its own request (endpoint, season, start, until), reserved and cached like today's requests. Pages can't be known in advance, so the client reserves each one itself just before fetching it; callers don't reserve them. `info()` is free. If the 200-call guard stops a run midway, the fetched pages stay in the day's cache.
- `until` is part of the cache key, so a same-day re-run is free only with the same `until`. Step 5 passes a fixed value for the day, not the current time; the methods' doc comments say so.
- Cache file names must be valid on Windows (no `:` from timestamps).
- **Schemas** keep only what we read. Games: `id`, `seasonType`, `status`, `startDate`, `neutralSite`, `homeTeamId`, `awayTeamId`, `homePoints`, `awayPoints` (nullable). Box scores: `gameId`, `teamId`, `opponentId`, `startDate`, and for `teamStats` and `opponentStats` the made / attempted counts, rebounds, total turnovers, total fouls and possessions (all nullable).

### Which games count

`status` is `final`, `seasonType` is `regular`, `startDate` is at or before `until`, and both teams are in the season's `/teams` list. The same list of games feeds the 12 stats and the ranks. `until` is applied here too, so the pure functions don't depend on the client's filter.

A game that passes every other filter but is still `scheduled` or `in_progress` is left out and tallied in `gamesNotFinal` (added after review): late source data shows up in step 5's report instead of a season quietly missing results. It isn't an error, so one late game doesn't stop a run.

### The 12 box-score stats

Sums over the team's counted games, from its own box-score rows (`t` = `teamStats`, `o` = `opponentStats`). Ratios of sums, never averages of game percentages. `plays = FGA + 0.475 x FTA + turnovers.total`.

| Column | Formula |
|---|---|
| `three_point_pct`, `two_point_pct`, `free_throw_pct` | `t` made / attempted |
| `opp_three_point_pct`, `opp_two_point_pct` | `o` made / attempted |
| `two_point_attempt_pct` | `t.2PA / t.FGA` |
| `offensive_rebound_pct` | `t.OREB / (t.OREB + o.DREB)` |
| `defensive_rebound_pct` | `t.DREB / (t.DREB + o.OREB)` |
| `cause_turnover_pct` | `o.turnovers / plays(o)` |
| `commit_foul_pct` | `t.fouls / plays(o)` |
| `draw_foul_pct` | `o.fouls / plays(t)` |
| `possessions` | mean of `t.possessions` over the games that have it |

A game without `possessions` is skipped for that stat only; its other numbers count.

These 12 columns plus `rpi_rank` and `schedule_strength_rank` are the 14 stat columns of `team_season_stats`. (The roadmap calls the whole set "our 16 stats".)

### RPI and schedule strength

NCAA formula on the counted games, as decided on 2026-12-18:

- **WP:** wins / games, each game weighted 1.4 for a road win or home loss, 0.6 for a home win or road loss, 1.0 at a neutral site.
- **OWP:** the mean over the team's games of the opponent's unweighted winning percentage, leaving out the opponent's games against this team. An opponent met twice counts twice; one with no other games is left out.
- **OOWP:** the mean over the team's games of the opponent's OWP.
- `RPI = 0.25 x WP + 0.50 x OWP + 0.25 x OOWP`; `schedule strength = (2 x OWP + OOWP) / 3`.
- **Ranks:** 1 is the highest value. Values equal to 12 decimals share the better rank (1, 2, 2, 4), so input order never matters.

### Output

`buildTeamSeasonStats({ teams, games, boxScores, until })` returns one entry per Division I team: `cbbdTeamId`, the 14 stat columns under their `team_season_stats` names (typed from `TeamSeasonStatsSupabase`), rounded as the database requires (possessions 1 decimal, percentages 3), and `gamesCounted`. It also returns the number of games counted, of games not final yet (`gamesNotFinal`) and of team rows without possessions, for step 5's report. Matching to our `team_id` through `programs.cbbd_team_id` is step 5.

It throws a `TransformError` naming the teams or games when:
- a counted game lacks points, is tied, or appears twice;
- a counted game lacks either team's box-score row, or a count other than `possessions` is null, or a side has no shots, defensive rebounds or fouls, or neither side has a turnover (added after review), or its points are more than 5 away from the final score (added after review: a box score only partly filled in; CBBD's own data is 2 off in 9 of 2026's 11,294 rows);
- a Division I team has no counted game, no game with possessions, or a value that isn't a finite number (a zero denominator, or an OWP with no usable opponent).

All problems found are listed in one error. Range and drift checks belong to step 5.

## Tests (written first)

- **Hand-built cases** with worked-out expected values: each formula; the three RPI weights; repeat opponents; the exclusion of the team's own games; shared ranks; every filter; each error.
- **Recorded 2026 data**, trimmed:
  - the whole season's games, in a compact form, for the ranks. Expected ranks come from a separate calculation, not from the code under test;
  - all box scores for a few teams, including one with missing possessions and several non-Division I games. An independent check: the sum of all their boxes equals CBBD's own season totals up to Selection Sunday, which are recorded too (regular-season boxes only, non-Division I games included).
- **Client:** paging with overlap, a page ending mid-game, a server limit below 3,000, a cursor that can't advance, the page cap, the budget guard mid-run, and a same-day re-run that makes no billable call.
- **Whole-season run** on the git-ignored recording, results in the PR description: 365 teams, all within the `team_season_stats` checks, and the comparison table above reproduced by the real code.

One small live run confirms `endDateRange` on both endpoints (up to 5 calls).

## Docs in this PR

`docs/TEAM-STATS-PIPELINE.md`:
- step 3 row done, step 3 "Verify" notes answered;
- the mapping table replaced by the formulas above (box scores, 0.475, CBBD possessions);
- step 4 row: accepted differences for rebounds and possessions, cutoff March 8;
- "To investigate": conference tournament games, free-tier endpoints and the 2026 window answered;
- call estimate: about 12 a run for a full season (3 + 1 pages of games, 5 + 1 of box scores, teams, conferences), instead of 5;
- schedule: weekly runs on Sunday nights instead of nightly ones, the last on Selection Sunday (owner, 2026-12-28), so at most about 75 calls a month.

## Left to the builder

Module internals, names inside `pipeline/transform/`, fixture format and which teams to record, wording of errors.
