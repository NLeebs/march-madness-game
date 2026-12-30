# Team Stats Pipeline - Roadmap (December 2026)

Moving team stats from Firebase to Supabase and replacing the TeamRankings scraper with a pipeline built on the CollegeBasketballData.com (CBBD) API. Companion to `docs/DIAGNOSIS.md`, laid out the same way: what exists today, findings, decisions, then a roadmap of small steps. Each step gets its own spec under `docs/superpowers/specs/` before it is built.

## Why

- **One backend.** Firebase only holds team stats. Removing it drops a dependency, eight `NEXT_PUBLIC_FIREBASE_*` env vars and a second service to keep alive.
- **Cost and speed in the app.** `/api/years` read the whole Firebase `team-statistics` collection to list years (DIAGNOSIS finding 62, fixed in step 1c). Start to season takes 8-10 s on the real backend (finding 57), and the team stats load is a suspect.
- **A scraper that keeps working.** Every season the owner hand-edits conference files, fixes renamed labels and runs the scrape in halves to dodge rate limits. Realignment and teams moving up to Division I mean code edits.
- **Earlier play.** Load stats during the season and keep them current until it ends, so a season is playable from early in the year instead of only after it ends.

## Goals, non-goals, anti-goals

**Goals**
1. The app reads team stats only from Supabase. Firebase is gone from the app, the scripts, `package.json` and the env.
2. One command loads or refreshes a season (`npm run stats:refresh -- --season 2027`), and the same command runs weekly during the season with no one at the keyboard.
3. Realignment, renamed teams and new Division I teams are picked up from the source and shown in a run report, not edited in code.
4. A bad run never reaches players: each run is a snapshot that goes live only when its checks pass. The last good snapshot keeps serving.
5. Gameplay stays recognizably the same. Stats derived from CBBD are checked against the 2026 TeamRankings numbers and the game-engine statistical checks before they go live.

**Non-goals**
- Player-level stats, live scores, or real tournament results.
- Changing the game engine's formulas. `playGame` keeps consuming the same `ConferenceMap` shape and the same 16 values.
- A UI for editing stats. Overrides, if needed, live in version-controlled config.

**Anti-goals** (would make this a failure even if it works)
- Any paid tier: Supabase stays on the free plan, CBBD on the free key, GitHub Actions on free minutes. A surprise bill is the worst outcome.
- A refresh that silently changes the stats under a game in progress: the season and its tournament must use the same numbers.
- A pipeline that needs the owner to read code to run it.

## Constraints

- **Supabase free plan:** 500 MB database, 5 GB egress a month. Stats are small (about 360 teams x 16 numbers a season) but per-game reads add up, so reads are cached. A season's stats as JSON are about 224 KB; three uncached reads a game would use the monthly egress in about 7,000 games, so step 1c caches per snapshot (a published snapshot never changes).
- **CBBD free key:** 1,000 calls a month, shared with College Football Data, reset on the 1st; over the limit the API answers 429. `GET /info` reports the balance and costs no calls. The key is a secret (`CBBD_API_KEY`): `.env.local` and a GitHub Actions secret, never `NEXT_PUBLIC_`. The app never calls CBBD at runtime; only the pipeline does.
- **Migrations auto-apply on merge to `main`** and must work with the deployed app code (`.claude/rules/database.md`). Backfill writes to the hosted project need explicit confirmation.
- **Change tracking:** statement-level triggers on `teams` queue a full rebuild of every stats job. The pipeline writes `teams` rows only when something really changed (`IS DISTINCT FROM`), never on a routine weekly run.
- **Game engine under characterization tests** (`.claude/rules/game-engine.md`). New stat values are new inputs, not new draws, so pins on the 360-team fixture don't move; the statistical checks are how we judge the new numbers.
- **Field token:** `POST /api/season` signs `{ yearId, snapshotId, field }` (v2, step 1c); `POST /api/bracket/simulation` reloads that snapshot's stats, so a weekly refresh never changes the stats under a game in progress. v1 tokens (no `snapshotId`) are still accepted for their 24 hours and play the year's latest snapshot, until step 8.

## How it works today

```
Loading: npm run stats:refresh -- --season <year> (step 5) syncs the teams, fetches, computes, checks, saves a draft
and publishes it if every check passes. stats:report reads snapshots, stats:publish publishes a held draft.
How to use them: README, "Loading a season". 2023-2026 were copied from Firebase in step 1b (one final published
snapshot each); the scraper and Firebase left the app in step 1c (the owner shuts the Firebase project down later).

Teams: npm run stats:sync-teams -- --season <year> (pipeline/, step 2) compares a season's teams, conferences and
CBBD links with CBBD and prints a report; it writes only with --write, through sync_season_teams.

Stats: pipeline/transform/ turns a season of CBBD games and box scores into the stat columns (step 3). pipeline/checks/ decides whether they may be published.

App reads: TeamStatsRepository (Supabase, anon client) <- loadSnapshotStats (unstable_cache per snapshot id, never expires)
           <- getTeamStatistics({ yearId, snapshotId? })   (no snapshotId: the year's latest published snapshot)
           <- /api/team-statistics (Start screen), PlaySeason (/api/season, signs the snapshot id into the field token),
              PlayTournament (/api/bracket/simulation, loads the token's snapshot)
           getYears -> Supabase years that have a published snapshot, with its day and whether it is final (none at all is an error, so it is never cached).
```

Hosted data (2026-12-18): Supabase `years` 2023-2026, 360-363 `teams` per year in 31-32 conferences, every team with a logo path. Logos are files in `public/team-logos/<conference>/` (moved to `public/team-logos/<slug>.png` in step 7).

## Findings (the scraper and data path before step 1c)

Numbered P1, P2... so they don't collide with `DIAGNOSIS.md`. The scraper was deleted in step 1c; P1-P10 are what the pipeline must not repeat.

| # | Severity | Finding |
|---|---|---|
| P1 | High | **Terms of service.** TeamRankings' ToS: users agree "not to access the Service by any means other than through the interface that is provided"; its stats are licensed from Sportradar. robots.txt allows the stat pages with `Crawl-delay: 10`, but the scraper ignores the delay and sends a spoofed 2017 Firefox user agent. *Fixed by moving to CBBD (step 3).* |
| P2 | High | **Wrong season in-season.** The year written is `new Date().getFullYear()`, so a December scrape of 2026-27 would overwrite 2026. In-season loading is impossible as written. *Season comes from the source (step 3).* |
| P3 | Med | **About 400 page loads a run, all at once.** One team page per team, the three ranking pages re-downloaded for each of 32 conferences, plus colour pages; 32 Python processes start together. Hence the rate limiting and the "run it in halves" advice. |
| P4 | Med | **Teams joined by display name.** Each source matches on a name string (`list-name` overrides), so a renamed label breaks the run. No stable IDs anywhere. |
| P5 | Med | **Conference membership is code.** 32 hand-maintained files; realignment and new Division I teams are code edits; nothing flags a team the source has but we don't. |
| P6 | Med | **All or nothing, no record.** No retries or backoff, no saved copy of what was downloaded, no report of what changed; one bad page fails the conference with a stack trace. |
| P7 | Med | **Two languages and a manual copy step.** TypeScript drives Python (with an unused Flask server) through stdin; Supabase only learns about new teams when a second script is run by hand. |
| P8 | Med | **Static facts re-scraped every year.** Colours, mascots and logos are scraped or hand-entered per season instead of stored once per program. |
| P9 | Low | **Logos filed by conference.** `public/team-logos/<conference>/...` goes stale on realignment (California's logo is under `pac12` but the team is in the ACC). *Fixed in step 7: one flat folder, named by program slug.* |
| P10 | Low | **Partial schema check.** zod checks the shape, not the values: a percentage of 0, 45 (not 0.45) or a missing team passes. `requirePlayableStats` catches some of it at game time, as a crash. |
| P11 | Low (cost) | **`/api/years` reads the whole Firebase collection** (= DIAGNOSIS finding 62, mitigated by a one-hour cache). *Fixed in step 1c: years with a published snapshot, Supabase only.* |
| P12 | Low | **Stats loaded three times per game** (Start screen, season, tournament), each a full Firebase document read, with no shared cache. *Fixed in step 1c: the three requests share one server cache entry per snapshot.* |

## Decisions

### Data source: CBBD API (owner's choice, 2026-12-18)

Considered:

| Option | Trade-off |
|---|---|
| A. Rebuild the TeamRankings scraper (16 stat pages instead of 365 team pages, polite delays, stable IDs) | Identical numbers, so no gameplay drift. Still against the ToS (P1), still breaks on label changes, conferences still hand-entered. |
| **B. CBBD API** (chosen) | Documented, versioned JSON with a free key whose terms allow use in apps. One call returns every team's season stats (team and opponent shooting, rebounds, turnovers, fouls, possessions, four factors); `/teams` and `/conferences/history` give stable team IDs, season-by-season conference membership, mascots, colours and logos. Our stats are derived from raw totals, so they differ slightly from TeamRankings (checked in step 4). Depends on a small third-party service. |
| C. CBBD with TeamRankings fallback | Twice the code to keep working. The source sits behind an interface so a fallback stays possible, but none is built. |

### RPI and schedule strength: computed from game results (owner's choice, 2026-12-18)

CBBD has no RPI. The pipeline computes it from the season's Division I games (`/games`), with the NCAA formula: `RPI = 0.25 x WP + 0.50 x OWP + 0.25 x OOWP`, WP weighted 1.4 for road wins / home losses and 0.6 for home wins / road losses, neutral 1.0, opponents' WP excluding games against the team. Schedule strength is ranked from the opponent part of RPI (`(2 x OWP + OOWP) / 3`). Both are stored as **ranks** (1 = best), which is what `playGame` reads today (`+rpi` comparison picks the favourite; `schedule-strength` is a rank difference over `NUMBER_OF_TEAMS`). It is close enough to TeamRankings' (step 4: Spearman 0.9998 for RPI, 0.936 for schedule strength).

### Season window and when a season is playable (owner's choice, 2026-12-18)

- **Games counted:** regular season and conference tournaments, up to and including Selection Sunday. No NCAA tournament, NIT or other postseason games, so real tournament results never feed the simulated one.
- **Weekly runs** on Sunday nights (US time), from January 1 to Selection Sunday (owner, 2026-12-28; first planned as nightly). Weekly keeps CBBD calls far below the limit; stats can be up to a week old. A first run on January 1 makes the season playable that day. The run on the night of Selection Sunday, after the last conference final, publishes the season's **final** snapshot, and scheduled runs stop for that year. Manual runs work any time (for example in December, to check the team list).
- **Playable from January 1**, once conference play has started. No date gates it (`years.playable_from` was dropped in step 6): a year is listed once it has a published snapshot, and the job publishes none before January 1. January 1 is also the baseline for who the teams are and which conference each is in.
- **Start screen:** defaults to the last complete season; an in-progress season is listed as "2027 (stats as of Jan 14)".
- **Dashboards** for an in-progress year mix brackets played on early and late stats. Accepted.
- **Quota:** the owner expects to stay well under 1,000 calls a month; a run is about 12 calls (step 3), so weekly runs take about 50-60 a month, and at most about 75 in January with the extra first run.

### Architect's calls (the owner can override)

1. **TypeScript only.** No HTML parsing is left, so Python's advantage is gone. One toolchain: zod for the API contract, vitest, the repo's tsconfig, `tsx` to run. The Python scraper, Flask and `data_scraping/` are deleted.
2. **Classic extract, transform, load stages with a snapshot in between.** Fetch (raw JSON, cached on disk per run) -> transform (pure functions, unit-tested on recorded fixtures) -> check -> load a *draft* snapshot -> publish. Each stage can be re-run from the one before without calling the API again.
3. **Snapshots, not overwrites.** A run writes a new `team_stat_snapshots` row and its `team_season_stats` rows in one transaction. The app reads the latest *published* snapshot for a year. A failed check leaves the draft unpublished and the previous snapshot live.
4. **Stable identity.** A `programs` table (one row per school, ever) holds identity only: slug, latest name, CBBD team id. The existing per-year `teams` table stays (it is referenced by games, picks and every stats table), gains `program_id`, and keeps the per-season details (name, logo, and now mascot and colours), so a saved bracket keeps showing the season it was played with (refined in the step 0/1a spec). Conferences gain the CBBD conference id. Name matching happens once, when existing rows are linked; after that everything joins on ids.
5. **One write path.** The pipeline writes only through `public.ingest_team_stat_snapshot(payload jsonb)`, a publish function and `public.sync_season_teams(payload jsonb)` (programs, conference links and a season's teams), all `service_role` only and pgTAP-tested, like `persist_bracket`; the one exception is a new season's `years` and scoring-rules rows, two plain inserts (step 7). No client can write any of the new tables; anon and authenticated can read published snapshots only.
6. **Same shape to the app.** `TeamStatsRepository` returns the same `ConferenceMap` from Supabase, so `playGame`, Redux and the components don't change. The 16 values become typed numeric columns with check constraints (percentages between 0 and 1, ranks between 1 and team count).
7. **Runs on GitHub Actions.** The repo is public, so scheduled workflows are free. It wakes up daily and publishes weekly during the season (step 6), plus a manual "Run workflow" button. Locally the same command runs with `.env.local`. No Edge Functions and no `pg_net` calls (free-plan rule: prefer the simplest free option).
8. **The token names the snapshot.** `signFieldToken` adds `snapshotId`; `PlayTournament` loads that snapshot, so a publish between season and tournament changes nothing for a game in progress.
9. **A report every run.** Markdown in the GitHub job summary (and printed locally): teams added, removed, renamed, moved conference; checks passed and failed; biggest stat changes since the last snapshot; API calls used and left. A problem that lasts until a second morning opens one GitHub issue, which emails the owner (step 6).

## Target architecture

```
CBBD API ──> pipeline/sources/cbbd   typed client: zod-validated responses, retry with backoff on 429/5xx,
               │                      call budget guard (GET /info), raw responses cached per run
               v
             pipeline/transform     pure: TeamSeasonStats -> our 16 stats; games -> RPI / SOS ranks;
               │                      teams + conference history -> program / team-season / conference changes
               v
             pipeline/checks        completeness (every Division I team), ranges, drift vs last snapshot,
               │                      unknown teams
               v
             pipeline/load          ingest_team_stat_snapshot (draft) -> publish_team_stat_snapshot
               │
             pipeline/cli           stats:refresh | stats:report | stats:publish | stats:sync-teams
               │
GitHub Actions (weekly in season, manual dispatch) or a local run

Supabase:  programs ─< teams (per year, + program_id) >─ conferences (+ cbbd id)
           years ─< team_stat_snapshots (status draft|published, as_of, source, checks) ─< team_season_stats

App:       TeamStatsRepository (Supabase, latest published or by snapshot id) -> same ConferenceMap
           getYears -> years that have a published snapshot (Supabase only)
```

`pipeline/` is a new top-level folder outside the Next.js app: it may import `models/` (zod schemas, `ConferenceMap`) but the app never imports `pipeline/`.

### Mapping CBBD to our 16 stats (built in step 3, `pipeline/transform/`)

From the box scores (`/games/teams`) of the games that count: final, regular season or conference tournament, both teams in Division I. CBBD's season totals (`/stats/team/season`) can't be used, because they include games against non-Division I teams. Every percentage is a ratio of the season's sums, `t` being the team and `o` its opponents.

| Our field | Formula |
|---|---|
| `three-point-percentage`, `two-point-percentage`, `free-throw-percentage` | `t` made / attempted |
| `opp-three-point-percentage`, `opp-two-point-percentage` | `o` made / attempted |
| `two-point-attempt-percentage` | `t.2PA / t.FGA` |
| `offensive-rebound-percentage` | `t.OREB / (t.OREB + o.DREB)` |
| `defensive-rebound-percentage` | `t.DREB / (t.DREB + o.OREB)` |
| `cause-turnover-percentage` | `o.turnovers / plays(o)` |
| `commit-foul-percentage` | `t.fouls / plays(o)` |
| `draw-foul-percentage` | `o.fouls / plays(t)` |
| `possessions` | mean of CBBD's own `possessions` over the games that have it |
| `rpi`, `schedule-strength` | ranks computed from `/games` (above) |
| `name`, `mascot`, `logo`, `primary-color`, `secondary-color` | from the season's `teams` row (CBBD `/teams` seeds a new season's rows) |

`plays = FGA + 0.475 x FTA + turnovers`: 0.475 fits the 2026 TeamRankings numbers better than the 0.44 first assumed.

**Differences from TeamRankings the owner chose (2026-12-28):**
- **Rebounds include team rebounds** (about 1.7 per side per game that no player is credited with): they are part of the game, so the team gets credit. Offensive rebound percentages are about 0.02 higher than TeamRankings', defensive ones about 0.02 lower.
- **`possessions` is CBBD's number as is**, about 2.1 a game lower than TeamRankings'. Games without it (28 in 2026) are skipped for this stat only.
- Expected effect: about 2 points per team fewer in simulated games (63.9 -> 61.8), with favourite wins and overtime about the same (measured in step 4).

## Roadmap - small steps

### Step 0 measurement (2026-12-21)

PR #45's preview (real Supabase and Firebase), laptop viewport, 5 cold runs (each after 12+ minutes idle, so the functions and the Firebase connection start cold) and 5 warm runs. Median / worst:

| | Cold | Warm |
|---|---|---|
| Page load until Start is enabled | 6.1 s / 6.5 s | 0.68 s / 2.0 s |
| Click Start until the season screen | 1.83 s / 2.0 s | 1.33 s / 1.33 s |
| `/api/team-statistics` server total | 1.40 s / 1.56 s | 0.22 s / 0.38 s |
| of which the Firebase read (`stats`) | 0.88 s / 0.96 s | 0.11 s / 0.26 s |
| `/api/season` server total | 1.45 s / 1.57 s | 1.20 s / 1.26 s |
| of which the season simulation (`sim`) | 0.98 s / 1.02 s | 0.88 s / 0.90 s |
| of which the Firebase read (`stats`, in parallel with `rules`) | 0.12 s / 0.19 s | 0.09 s / 0.11 s |

- The 8-10 s of finding 57 did not reproduce: Start to the season screen is 1.3-2.0 s. Most of that is the season simulation on the server (about 0.9-1.0 s), not Firebase.
- Firebase is slow only cold: the first read in a cold function takes about 0.9 s and is the largest part of the Start screen's 1.4 s stats request. Warm it is about 0.1 s. Step 1c removes that cold cost from the Start screen; it will not make Start -> season much faster.
- The rest of the cold Start-screen wait (about 4.5 s of 6.1 s) is page load, `/api/years` and function cold starts, outside the stats code.

### After step 1c (2026-12-22)

PR #47's preview (real Supabase, no Firebase), 2560 px viewport. Each year 2023-2026 played from Start to the recap (no errors; 2023 and 2024 seed 60 + 4 + 4). "Cache cold" is the first stats request for a snapshot after the deploy (4 runs, one per year); not the 12-minute-idle method of step 0, so function cold starts are not in it. Median / worst:

| | Cache cold | Warm |
|---|---|---|
| Click Start until the season screen | | 1.38 s / 1.42 s |
| `/api/team-statistics` server total | 0.49 s / 0.86 s | 0.14 s / 0.34 s |
| of which the snapshot lookup (`snapshot`, not cached) | 0.10 s / 0.18 s | 0.12 s / 0.22 s |
| of which the stats read (`stats`, cached per snapshot) | 0.39 s / 0.68 s | 0.018 s / 0.12 s |
| `/api/season` server total | | 1.11 s / 1.19 s |
| of which the season simulation (`sim`) | | 0.81 s / 0.88 s |
| of which `snapshot` + `stats` | | 0.14 s / 0.15 s |
| `/api/bracket/simulation` server total | | 0.31 s / 0.44 s |

- The stats read is now about 18 ms warm (Firebase: 0.11 s) and at most 0.7 s on a cache miss (Firebase cold: 0.9 s), and a miss happens only on the first read of a snapshot from the data cache, not on every cold function.
- The uncached latest-snapshot lookup (about 0.1 s) is now most of the Start screen's stats request. Step 6 leaves it uncached: caching it would delay new stats.
- Start -> season is unchanged within noise (1.3-1.4 s): the season simulation is still most of it, as step 0 predicted.

Each step is its own branch and PR with its own spec. Order: measure, then get Firebase out (the owner's first priority), then build the new pipeline on top.

| # | Step | Notes |
|---|---|---|
| **0** | **Measure Start -> season** (finding 57): `Server-Timing` headers on `/api/season`, `/api/team-statistics` and `/api/bracket/simulation` (kept, to re-measure after 1c), measured on a preview with the real backend. **Done with 1a (PR #45); results below.** | Tells us whether the Firebase read is the slow part, so steps 1c and 5 promise only what they deliver. |
| **1a** | Spec: `docs/superpowers/specs/2026-12-18-team-stats-step0-1a-design.md`. **Schema** (additive migration): `programs` (seeded from today's `teams`, with the four renamed schools linked), `teams.program_id` + mascot and colours, `conferences.key`, `conferences.cbbd_conference_id`, `team_stat_snapshots`, `team_season_stats` with typed columns and check constraints; RLS (public read of published only, no client writes); `ingest_team_stat_snapshot` and `publish_team_stat_snapshot` (`service_role`); pgTAP first; regenerate types. Also this roadmap doc (no docs-only PRs). | Works with the deployed app, which still reads Firebase. Snapshot pruning is not needed with weekly runs (step 6). |
| **1b** | **Backfill 2023-2026 from Firebase**: one-off script reads each Firebase year, fills mascot and colours on the existing `teams` rows, loads one published snapshot per year (`source = 'teamrankings'`), and proves parity: the `ConferenceMap` built from Supabase deep-equals the Firebase document for every year. Spec: `docs/superpowers/specs/2026-12-21-team-stats-step1b-design.md`. **Done 2026-12-21 (PR #46): 4 final published snapshots, 1,446 stats rows, mascot and colours on all 1,446 `teams` rows of 2023-2026 (9 have no secondary colour), parity equal for every year.** | Writes to the hosted project: run only with explicit confirmation. Dry-run against local first. |
| **1c** | **Switch reads, remove Firebase from the app**: `TeamStatsRepository` on Supabase (anon client, so the stats can be cached; latest published snapshot or a given id); `getYears` from Supabase only (fixes P11 / finding 62); `snapshotId` in the field token; cache stats per snapshot on the server (P12); delete `src/firebase/`, `getTeamStatData`, the old scraper and copy scripts, the `firebase` package and the `NEXT_PUBLIC_FIREBASE_*` env vars. E2E fake backend unchanged (it fakes `/api`). Spec: `docs/superpowers/specs/2026-12-22-team-stats-step1c-design.md`. **Done 2026-12-22 (PR #47).** Also fixed: at-large bids are now 68 minus the year's conference count (they were fixed at 37 for 31 conferences), so 2023 and 2024 (32 conferences, Pac-12 included) seed a 68-team field; their tournaments had been rejected since step 9. 31-conference years play exactly as before. The backfill script (`scripts/stats/`) went with Firebase, so a local database has no team stats until step 5: develop against the hosted project. | Firebase is out of the app here. Until step 5 there is no way to load a new season, which is fine before 2027 data is wanted. The Firebase project itself is shut down by the owner after a soak. |
| **2** | **CBBD client + team registry**: typed client (zod schemas, retries, budget guard, daily on-disk cache); a checked-in link file (`pipeline/config/cbbd-links.json`) for the conferences and for the schools whose names differ; `stats:sync-teams --season N` links programs and conferences to CBBD ids, creates and updates the season's `teams` rows from `/teams?season=N` and `/conferences` through the `sync_season_teams` RPC, and reports new, moved, renamed and dropped teams and missing logos. Dry run unless `--write`. Spec: `docs/superpowers/specs/2026-12-22-team-stats-step2-design.md`. **Done (PR #48).** Hosted runs, each with the owner's go-ahead: 2026 (links only) done 2026-12-28; 2027 after January 1, when its `years` row exists. | CBBD's `season` number is our year (verified: 2026 = 2025-26). From 2027 on, team name, mascot and colours come from CBBD (owner, 2026-12-22), except the colours in `pipeline/config/colour-overrides.json` (North Texas and Charlotte stay green; owner, 2026-12-28); logos and conference names stay ours. A season freezes at its first published snapshot: after that only links are written, so the `loadSnapshotStats` cache key needs no bump (frozen years are never changed). Writes `teams` only on real change (change-tracking triggers). |
| **3** | **Transform**: the client fetches a season's games and team box scores, page by page; pure functions turn them into the 12 box-score stats (table above) and the RPI and schedule strength ranks. Data it can't trust (a final game without a score, or whose box score is missing or doesn't add up to it, a game listed twice, a team without games) stops the run with a list. Spec: `docs/superpowers/specs/2026-12-28-team-stats-step3-design.md`. **Done (PR #50).** | Verified: `/games` returns at most 3,000 games and `/games/teams` 3,000 rows, with no sign of the cut, so the client pages until nothing new comes (4 + 6 calls for a full season). `neutralSite` marks neutral sites; non-Division I teams have no conference and aren't in `/teams`; `pct` fields are 0-100 and not used. A full 2026 run gives 365 teams and 5,647 games. |
| **4** | **Parity check vs TeamRankings 2026**: per-stat differences, rank correlation, and 200,000 games plus 200 full seasons played on each source's numbers. Record: `docs/superpowers/specs/2026-12-29-team-stats-step4-parity.md`. **Done 2026-12-29: signed off by the owner**, one-time check, no code. | Shooting, turnovers, fouls, RPI (Spearman 0.9998) and schedule strength (0.936) meet the targets; rebound percentages and possessions miss them by the owner's choice (see "Mapping"). Points per team 63.9 -> 61.8, all from possessions; favourite wins, margins, overtime and upsets about the same. The engine's own statistical checks were dropped as a target: their expected values belong to a made-up test league. |
| **5** | **Pipeline end to end**: `stats:refresh --season N` = sync teams, fetch, transform, check (completeness, ranges, drift vs last snapshot, unknown teams), load draft, publish if every check passes, report; `stats:report` and `stats:publish --snapshot` for a held draft. Re-running the same day replaces that day's draft. | Adds a short "Loading a season" section to the README (the old `data_scraping/data_scrape.md` was already deleted in step 1c). Also a way to load a local database, so local development no longer needs the hosted project. Spec: `docs/superpowers/specs/2026-12-29-team-stats-step5-design.md`. **Done (PR #51).** Replayed over the 12 weeks of 2026: every week publishes, and every week is held when 2% of the box scores are missing. Loading 2027 on the hosted project waits for the owner's OK and the January 1 `years` row. |
| **6** | **Weekly in-season run**: a GitHub Actions workflow wakes up every morning at 11:17 UTC and runs `stats:scheduled`, which publishes only what is due: the stats of December 31, of every Sunday, and of Selection Sunday (the Sunday before the third Thursday of March) as the final snapshot. A failed, held or dropped run is tried again the next morning. A problem that lasts until a second morning becomes one GitHub issue that closes itself; a held draft can be released with a button. Sentry's cron monitor watches that the job runs at all. Outside the season a monthly read-only check of CBBD's data. In-progress years show "stats as of <date>", and the year lists open on the last complete season. Spec: `docs/superpowers/specs/2026-12-29-team-stats-step6-design.md`. **Done (PR #52).** | `years.playable_from` was dropped: a year is listed once it has a published snapshot. No snapshot pruning: about a dozen small snapshots a season. Budget: about 12 calls for a run that does something, at most about 370 a month if every day fails, of 1,000. GitHub switches off the schedule of a public repository after 60 days without activity, so every run re-enables it. Secrets in the GitHub environment `team-stats`, used only by this workflow on `main`. |
| **7** | **New season, team logos and an admin to-do issue**: `stats:refresh --write` creates the current season's `years` row and scoring rules when they are missing, on the hosted project and locally with the same code (both it and `stats.add_current_year()` leave existing rows alone). Every logo is `public/team-logos/<program slug>.png` (P9), derived from the slug: `logos.json` is gone, and a school without a file shows a basketball and never stops the stats. The daily job keeps a GitHub issue "Admin to-do": the schools without a logo, ticked off by themselves, and the owner's own chores. Spec: `docs/superpowers/specs/2026-12-30-team-stats-step7-design.md`. **First PR: Done (PR pending)**; merge it after the January 1 publish has gone well. The second PR moves the stored logo paths of every season to the new files (a migration, `use_flat_team_logos()`). | An admin role and page were considered and dropped: a GitHub issue does the same without new code to secure. Marking schools in transition to Division I was dropped: CBBD's data doesn't say who they are, and the game doesn't use it. `NUMBER_OF_TEAMS` (360) stays fixed (formula changes are a non-goal). Logos stay self-hosted files; Le Moyne, New Haven and West Florida have their real ones. |
| **8** | **Clean-up**: close DIAGNOSIS finding 57 (62 was fixed in step 1c), stop accepting v1 field tokens (no `snapshotId`, `utils/api/fieldToken.ts`), add a `.claude/rules/pipeline.md`, make `teams.program_id` `not null` once every writer sets it, retire `stats.add_current_year()` and its cron, once the pipeline has created a season or a rehearsal has shown it (step 7's did), delete the old conference folders in `public/team-logos/` and bump the `loadSnapshotStats` cache key to `v2` in the same PR (cached stats may still hold the old paths), drop `use_flat_team_logos()`. | |

## To investigate (owner input may be needed)

- **CBBD terms beyond commercial use:** check `collegebasketballdata.com/terms` for limits on storing or redistributing derived stats, and add the attribution "Data provided by CollegeBasketballData.com" on the Start screen or About (optional per their terms, but good practice).
- **How CBBD marks conference tournament games:** answered in step 3. They are `regular` (with `gameType: "TRNMNT"`), the last one on Selection Sunday; NIT and NCAA games are `postseason`.
- **How long CBBD data takes to update after games:** no longer matters (step 6). A run starts after 10:00 UTC, and whatever is late is tried again every morning, Selection Sunday included.
- **Free-tier endpoints and quota:** answered. `/info`, `/teams`, `/conferences`, `/games`, `/games/teams` and `/stats/team/season` all work on the free key (steps 2 and 3). `/teams` carries each season's conference, so `/conferences/history` is not needed. The key is used only for this project; the budget guard stops a run that would leave fewer than 200 calls in the month.
- **Window of the 2026 TeamRankings numbers:** the last scrape ran in early March 2026, before the conference tournaments (owner, 2026-12-22). Step 3 found that games through March 8 US time fit best (`until` = `2026-03-09T10:00:00.000Z`).
- **How soon a final game gets its box score:** no longer matters much (step 5). A game without a final score or a usable box score is left out and listed in the report; the run publishes if at most 1% of the games are missing and holds the draft otherwise. The next run picks the game up.
- **Historical seasons:** keep 2023-2026 as TeamRankings numbers, or regenerate them from CBBD for consistency once step 4 passes. Proposed: keep them, so saved brackets match the stats they were played with.
