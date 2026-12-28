# Team stats step 3: CBBD transform - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fetch a season's games and box scores from CBBD completely, and turn them with pure functions into the 12 box-score stats and 2 ranks stored per team in `team_season_stats`.

**Architecture:** The existing CBBD client gains two paged methods. A new `pipeline/transform/` folder holds pure functions: pick the games that count, sum box scores, compute RPI, then assemble, round and check. Nothing calls it from a CLI yet (step 5).

**Tech Stack:** TypeScript (strict), zod 4, vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-12-28-team-stats-step3-design.md`

## Global Constraints

- Branch `feat/team-stats-step3`. Conventional commits ending with the `Co-Authored-By` line. No `any`, `as any`, `@ts-ignore`. Never run `vitest -u`.
- `pipeline/` never imports anything that imports `server-only` or Next; the app never imports `pipeline/`.
- Tests never call CBBD. Only Task 6 makes live calls, at most 5. Never print `CBBD_API_KEY`.
- No hosted write, no migration, no CLI command, no change to the app or game engine.
- A game counts when `status` is `final`, `seasonType` is `regular`, `startDate` is at or before `until`, and both teams are in the season's `/teams` list.
- `plays = FGA + 0.475 x FTA + turnovers.total`. Stats are ratios of sums, computed from raw counts, never from CBBD's `pct` fields.
- `possessions` is the mean of CBBD's own number over the games that have it.
- Rounding: possessions 1 decimal, percentages 3.
- Recordings are in `.superpowers/sdd/2026-12-28-team-stats-step3/recorded/` (git-ignored; `W` below is its parent folder). Never re-record.

## Review Focus

1. A final game whose box score hasn't been filled in yet (every count 0 instead of null): must be reported, not added as zeros. (Task 3)
2. The same game listed under two ids: must be reported, not counted twice. (Task 2)
3. A box-score row naming a different opponent than its game: must be reported. (Task 3)
4. `possessions` of 0: treated as missing, so it can't drag the average down. (Task 3)
5. An `until` that isn't a valid timestamp: must throw, not filter out every game. (Task 2)

## File Structure

| File | Responsibility |
|---|---|
| `pipeline/sources/cbbd/schemas.ts` | + game and team box score schemas |
| `pipeline/sources/cbbd/client.ts` | + `games`, `teamBoxScores`, paging |
| `pipeline/cli/syncTeams.ts` | `SyncDeps.client` narrowed to the methods it uses |
| `pipeline/transform/selectGames.ts` | the games that count |
| `pipeline/transform/boxScoreStats.ts` | sums and the 12 stats |
| `pipeline/transform/rpi.ts` | ratings and ranks |
| `pipeline/transform/buildTeamSeasonStats.ts` | assemble, round, check |
| `pipeline/transform/TransformError.ts`, `index.ts` | error type, barrel |
| `tests/factories/cbbd.factory.ts` | `buildCbbdGame`, `buildCbbdBoxScore`, `buildCbbdBoxScorePair` |
| `tests/fixtures/cbbd/` | `games-2026.json`, `box-scores-2026.json`, `expected-2026.json`, `season2026.ts` (loader) |

---

### Task 1: Paged client methods

**Files:**
- Modify: `pipeline/sources/cbbd/schemas.ts`, `pipeline/sources/cbbd/client.ts`, `pipeline/cli/syncTeams.ts`
- Create: `tests/factories/cbbd.factory.ts` (export from `tests/factories/index.ts`)
- Test: `tests/unit/pipeline/sources/cbbd/paging.test.ts`, `schemas.test.ts`

**Interfaces (produces):**

```ts
// schemas.ts
type CbbdGame = {
  id: number; startDate: string;
  seasonType: "preseason" | "regular" | "postseason";
  status: "scheduled" | "in_progress" | "final" | "postponed" | "cancelled";
  neutralSite: boolean; homeTeamId: number; awayTeamId: number;
  homePoints: number | null; awayPoints: number | null;
};
type CbbdShots = { made: number | null; attempted: number | null };
type CbbdBoxScoreSide = {
  fieldGoals: CbbdShots; twoPointFieldGoals: CbbdShots; threePointFieldGoals: CbbdShots; freeThrows: CbbdShots;
  rebounds: { offensive: number | null; defensive: number | null };
  turnovers: { total: number | null }; fouls: { total: number | null };
  possessions: number | null;
};
type CbbdTeamBoxScore = {
  gameId: number; teamId: number; opponentId: number; startDate: string;
  teamStats: CbbdBoxScoreSide; opponentStats: CbbdBoxScoreSide;
};
// CbbdClient
games(season: number, until: string): Promise<CbbdGame[]>;
teamBoxScores(season: number, until: string): Promise<CbbdTeamBoxScore[]>;
// factories: overrides are Partial; numbers below are the defaults Task 3 relies on
buildCbbdGame(overrides?: Partial<CbbdGame>): CbbdGame;           // final, regular, not neutral, home 1 beats away 2 70-60
buildCbbdBoxScore(overrides?: Partial<CbbdTeamBoxScore>): CbbdTeamBoxScore;
buildCbbdBoxScorePair(game: CbbdGame): CbbdTeamBoxScore[];        // home row, then its mirror for the away team
```

`seasonType` and `status` are zod enums, so a renamed value fails loudly instead of dropping games. `startDate` is `z.iso.datetime()`.

Default box score sides: team FG 27/60, 2P 20/40, 3P 7/20, FT 15/20, rebounds 10/25 (off/def), turnovers 12, fouls 18, possessions 68; opponent FG 24/58, 2P 18/38, 3P 6/20, FT 12/16, rebounds 9/24, turnovers 14, fouls 17, possessions 69.

- [ ] **Step 1: Write failing schema tests** in `schemas.test.ts`: a game and a box score with an extra field parse and drop it; null points and null counts parse; `status: "finished"` and `startDate: "soon"` fail.

- [ ] **Step 2: Write failing paging tests** in `paging.test.ts`. The fake API holds a list of rows and answers `/games` and `/games/teams` like CBBD: filter `startDate >= startDateRange` and `<= endDateRange`, order by `startDate`, cut at a `limit` option. `/info` answers with `remainingCalls` minus calls made. Tests:

```ts
it("returns every game once across overlapping pages")            // 7 games, limit 3, two sharing a startDate at a page edge
it("returns both rows of a game split by a page edge")            // box scores, limit 3
it("is complete whatever the server's limit is")                  // same rows for limit 3, 4 and 100
it("sends season, endDateRange and the last startDate")           // first URL has no startDateRange; second has the last row's
it("stops after the page that brings nothing new")                // 2 games, limit 100: exactly 2 data calls
it("returns an empty list for a season without games")            // 1 data call
it("fails when 1,000 rows share the cursor's startDate")          // limit 1000, 1,001 games at one time: /can't page past/
it("fails after 20 pages")                                        // limit 2, 60 games: /more than 20 pages/
it("reserves each page: the budget guard stops a run midway")     // remaining 201, limit 3: first page fetched, then /budget guard/
it("resumes from the pages already cached that day")              // second client after the guard: first page not fetched again
it("makes no billable call for the same season and until")        // second client: billableCalls() === 0, equal result
it("fetches again for another until")
it("fetches again with refresh")
it("writes cache file names without a colon")
```

- [ ] **Step 3: Run** `npx vitest run tests/unit/pipeline/sources`. Expected: the new tests FAIL (`games` is not a function, schemas missing).

- [ ] **Step 4: Implement.** Keep the exported `CbbdRequest` as it is; page requests are an internal request type, `{ endpoint: "games" | "games/teams"; season; from: string | null; until }`, that goes through the existing `requestKey` / `cached` / `reserve` paths. Query names: `season`, `startDateRange`, `endDateRange`. In `requestKey`, drop `:` and turn `/` into `-`. The loop, shared by both methods:

```ts
async function allPages<T extends { startDate: string }>(page: (from: string | null) => Promise<T[]>, keyOf: (row: T) => string) {
  const rows = new Map<string, T>();
  let from: string | null = null;
  for (let count = 1; count <= MAX_PAGES; count++) {        // 20
    const batch = await page(from);
    const before = rows.size;
    for (const row of batch) if (!rows.has(keyOf(row))) rows.set(keyOf(row), row);
    if (rows.size === before) {
      if (batch.length >= STUCK_PAGE_ROWS) throw ...;        // 1000: can't page past <from>
      return [...rows.values()];
    }
    from = batch[batch.length - 1].startDate;
  }
  throw ...;                                                 // more than 20 pages
}
```

A page already in today's cache isn't reserved; any other is reserved just before its fetch. Doc comment on both methods: `until` is part of the cache key, so pass a fixed value for the day, not the current time. In `syncTeams.ts`, `SyncDeps.client` becomes `Pick<CbbdClient, "info" | "reserve" | "teams" | "conferences" | "billableCalls">`.

- [ ] **Step 5: Run** `npx vitest run tests/unit/pipeline` and `npx tsc --noEmit`. Expected: PASS, no type errors.

- [ ] **Step 6: Commit** `feat(pipeline): fetch a season's games and box scores from CBBD`

---

### Task 2: The games that count, and the recorded season

**Files:**
- Create: `pipeline/transform/TransformError.ts`, `selectGames.ts`, `index.ts`; `tests/fixtures/cbbd/games-2026.json`, `box-scores-2026.json`, `expected-2026.json`, `season2026.ts`
- Test: `tests/unit/pipeline/transform/selectGames.test.ts`

**Interfaces:**
- Consumes: `CbbdGame`, the factories (Task 1).
- Produces:

```ts
class TransformError extends Error { constructor(readonly problems: string[]) }   // message lists every problem, one per line
type CountedGame = { id: number; neutralSite: boolean; homeTeamId: number; awayTeamId: number; homePoints: number; awayPoints: number };
selectGames(games: CbbdGame[], divisionOneIds: ReadonlySet<number>, until: string): { games: CountedGame[]; problems: string[] };
// tests/fixtures/cbbd/season2026.ts
SELECTION_SUNDAY_2026 = "2026-03-16T03:59:59.000Z";
games2026: CbbdGame[];                 // all 6,318
boxScores2026: CbbdTeamBoxScore[];     // both rows of every final regular game of the fixture teams
expected2026: {
  ranks: Record<string, { rpi_rank: number; schedule_strength_rank: number }>;           // all 365 teams
  stats: Record<string, Record<string, number>>;                                         // the 12 stats, unrounded, per fixture team
  seasonTotals: Record<string, { games: number; teamStats: CbbdBoxScoreSide; opponentStats: CbbdBoxScoreSide }>;
};
```

Fixture teams: Duke (72), Florida A&M (85), Miami (OH) (167), Delaware State (67). Between them they have 5 games without possessions, 9 games against non-Division I teams and 2 unplayed games.

- [ ] **Step 1: Write the fixtures** with a script in `W`. `games-2026.json` is compact: one array per game, `[id, startDate, seasonType, status, neutralSite, homeTeamId, awayTeamId, homePoints, awayPoints]`, one game per line; `season2026.ts` turns it into objects. Box scores keep only the schema's fields. `seasonTotals` comes from `stats-2026-to-selection.json`. `ranks` (end `2026-03-16T04:00`) and `stats` come from the brainstorming prototypes `W/a2.mjs` and `W/analyse.mjs` (with 0.475 and mean of non-null possessions), **not** from the code this plan builds. Check: 6,318 games, 365 ranks, Duke RPI rank 1, all fixture files together under 1 MB.

- [ ] **Step 2: Write failing tests:**

```ts
it("counts a final regular-season game between two Division I teams")
it.each([["postponed game", { status: "postponed" }], ["scheduled game", { status: "scheduled" }],
  ["NCAA game", { seasonType: "postseason" }], ["non-Division I away team", { awayTeamId: 999 }],
  ["non-Division I home team", { homeTeamId: 999 }]])("leaves out a %s")
it("counts a game at exactly `until` and leaves out a later one")
it("compares times, not text")                      // until "2026-03-01T00:00:00+02:00" against a Z startDate
it("throws a TransformError for an invalid until")  // "", "soon"
it.each(["missing home points", "missing away points", "a tie"])("reports %s with the game id")
it("reports a game id listed twice")
it("reports the same teams at the same time under two ids")
it("counts 5,647 games of the 2026 season, with no problems")
```

- [ ] **Step 3: Run** `npx vitest run tests/unit/pipeline/transform`. Expected: FAIL, module not found.
- [ ] **Step 4: Implement `selectGames`.** A game with a problem is left out of `games` and named in `problems`. The two-ids check ignores home/away order.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(pipeline): pick the games that count towards team stats`

---

### Task 3: The 12 box-score stats

**Files:**
- Create: `pipeline/transform/boxScoreStats.ts`
- Test: `tests/unit/pipeline/transform/boxScoreStats.test.ts`

**Interfaces:**
- Consumes: `CountedGame`, fixtures (Task 2); factories (Task 1).
- Produces:

```ts
type BoxScoreStatName = "possessions" | "three_point_pct" | "two_point_pct" | "free_throw_pct" | "two_point_attempt_pct"
  | "offensive_rebound_pct" | "draw_foul_pct" | "defensive_rebound_pct" | "opp_three_point_pct" | "opp_two_point_pct"
  | "cause_turnover_pct" | "commit_foul_pct";
type BoxScoreStats = Record<BoxScoreStatName, number>;       // unrounded; NaN when a team has no game with possessions
boxScoreStats(games: CountedGame[], boxScores: CbbdTeamBoxScore[]): {
  stats: Map<number, BoxScoreStats>;       // by CBBD team id
  gamesCounted: Map<number, number>;
  rowsWithoutPossessions: number;
  problems: string[];
};
```

- [ ] **Step 1: Write failing tests.** One default game (home 1, away 2) gives team 1:

```ts
expect(stats.get(1)).toEqual({
  possessions: 68, three_point_pct: 7 / 20, two_point_pct: 20 / 40, free_throw_pct: 15 / 20,
  two_point_attempt_pct: 40 / 60, offensive_rebound_pct: 10 / (10 + 24), defensive_rebound_pct: 25 / (25 + 9),
  opp_three_point_pct: 6 / 20, opp_two_point_pct: 18 / 38,
  cause_turnover_pct: 14 / (58 + 0.475 * 16 + 14), commit_foul_pct: 18 / (58 + 0.475 * 16 + 14),
  draw_foul_pct: 17 / (60 + 0.475 * 20 + 12),
}); // toBeCloseTo(…, 12) per key
```

and:

```ts
it("divides sums, not averages of games")                      // second game 3P 3/10: 10 / 30
it("averages possessions over the games that have them")       // 68 and null: 68; the null game's shots still count
it("treats 0 possessions as missing")
it("gives NaN possessions when no game has them")
it("ignores rows of games that don't count")
it.each([...])("reports %s, naming the game and team")
  // missing home row, missing away row, a null count, no field goal attempts (all counts 0), a row naming another opponent, two rows for one team
it("matches the separately calculated 2026 stats")             // 4 fixture teams, 12 stats, within 1e-9
it("adds up to CBBD's own season totals")
```

The last test passes `selectGames` a set of every team id in the fixture boxes, so non-Division I games count, and compares `games` and every ratio that needs no possessions with the same formulas applied to `seasonTotals`.

- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline/transform/boxScoreStats.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `boxScoreStats`.** Each team's numbers come from its own rows (`teamStats`, `opponentStats`).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(pipeline): team stats from Division I box scores`

---

### Task 4: RPI and schedule strength

**Files:**
- Create: `pipeline/transform/rpi.ts`
- Test: `tests/unit/pipeline/transform/rpi.test.ts`

**Interfaces:**
- Consumes: `CountedGame`, fixtures (Task 2).
- Produces:

```ts
type TeamRating = { rpi: number; scheduleStrength: number };   // NaN when it can't be computed
computeRatings(games: CountedGame[]): Map<number, TeamRating>;
rankByValue(values: Map<number, number>): Map<number, number>;  // 1 = highest; equal to 12 decimals share the better rank
```

- [ ] **Step 1: Write failing tests.** Worked example, teams A, B, C; games: A home beats B; A wins at C; B beats C at a neutral site; B wins at A.

| | WP | OWP | OOWP | RPI | Schedule strength |
|---|---|---|---|---|---|
| A | 2.0 / 3.4 | 2/3 | 11/18 | 0.633170 | 35/54 |
| B | 2.4 / 3.0 | 2/3 | 11/18 | 0.686111 | 35/54 |
| C | 0 | 1/2 | 2/3 | 0.416667 | 5/9 |

```ts
it("computes the worked example")                                   // toBeCloseTo(…, 6)
it("gives a neutral-site result the same weight for either team")   // swapping home and away changes nothing
it("ignores the order of games")
it("leaves out an opponent with no other games")
it("gives NaN to a team whose opponents played only that team, and to no other team")
it("ranks 1 as the highest, and ties share the better rank")        // values 3, 2, 2 + 1e-14, 1 -> 1, 2, 2, 4
it("matches the separately calculated 2026 ranks")                  // all 365 teams, both ranks, exact
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline/transform/rpi.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the spec's "RPI and schedule strength" section. OWP and OOWP average over games, so an opponent met twice counts twice. OOWP leaves out opponents whose OWP is NaN.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(pipeline): RPI and schedule strength ranks from game results`

---

### Task 5: Assemble a season

**Files:**
- Create: `pipeline/transform/buildTeamSeasonStats.ts` (export the public functions and types from `index.ts`)
- Test: `tests/unit/pipeline/transform/buildTeamSeasonStats.test.ts`

**Interfaces:**
- Consumes: `selectGames`, `boxScoreStats`, `computeRatings`, `rankByValue`, `TransformError`; `CbbdTeam` (`id`, `school`).
- Produces (step 5 of the roadmap uses it):

```ts
type TeamStatColumns = Omit<TeamSeasonStatsSupabase, "snapshot_id" | "team_id">;
type TeamSeasonStatsEntry = TeamStatColumns & { cbbdTeamId: number; gamesCounted: number };
buildTeamSeasonStats(input: { teams: CbbdTeam[]; games: CbbdGame[]; boxScores: CbbdTeamBoxScore[]; until: string }):
  { teams: TeamSeasonStatsEntry[]; gamesCounted: number; rowsWithoutPossessions: number };
```

- [ ] **Step 1: Write failing tests** on a small league: teams A, B, C and Task 4's four games, box scores from `buildCbbdBoxScorePair`.

```ts
it("returns one entry per Division I team, in the order of `teams`")   // ranks: RPI B 1, A 2, C 3; schedule strength A 1, B 1, C 3
it("rounds possessions to 1 decimal and percentages to 3")
it("has exactly the stat columns of team_season_stats")                // keys, minus cbbdTeamId and gamesCounted
it("counts games and rows without possessions")
it("lists every problem in one TransformError")                        // a tie and a missing box row in different games
it("names a Division I team with no counted game")
it("names a team with no game that has possessions")
it("names a team and stat whose value isn't a finite number")          // no three-point attempts all season
it("names a team with no usable opponent for RPI")
it("doesn't change its input")                                         // deep-frozen
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/pipeline/transform`. Expected: the new file FAILS, module not found.
- [ ] **Step 3: Implement.** Problems name teams by `school`. Collect them all, then throw once.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(pipeline): build a season's team stats from CBBD data`

---

### Task 6: Whole-season check, live check, docs

**Files:**
- Create (git-ignored): `W/wholeSeason.ts`, `W/live.ts`
- Modify: `docs/TEAM-STATS-PIPELINE.md`

**Interfaces:** Consumes `createCbbdClient` (Task 1) and `buildTeamSeasonStats` (Task 5).

- [ ] **Step 1: Run the whole 2026 season** through `buildTeamSeasonStats` from the recordings with `tsx`, parsing them with the real schemas. Expected: 365 teams, 5,647 games, 56 rows without possessions, no error; every value within the `team_season_stats` checks (possessions 40-100, percentages strictly between 0 and 1, ranks 1-365).
- [ ] **Step 2: Compare** with `recorded/tr-2026.json` (joined on `teams.programs.cbbd_team_id`), using `until` `2026-03-09T10:00:00.000Z`. Expected: the spec's comparison table, within rounding. Save the output in `W` for the PR description. A difference is a bug to debug, not a number to edit.
- [ ] **Step 3: Live check:** with the real client, `games(2026, "2025-11-04T10:00:00.000Z")` and `teamBoxScores` with the same `until`. Expected: the same ids as the recordings cut at that time, and at most 5 billable calls (4 planned). Print counts only.
- [ ] **Step 4: Update `docs/TEAM-STATS-PIPELINE.md`** as listed in the spec's "Docs in this PR". Mark step 3 "Done (PR pending)".
- [ ] **Step 5: Verify, in parallel:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`; then `npm run build`. Expected: all pass. E2E isn't needed: nothing the app imports changed (confirm with `git diff --stat main`).
- [ ] **Step 6: Commit** `docs: mark team stats step 3 done`. Stop and ask the owner before pushing or opening the PR.
