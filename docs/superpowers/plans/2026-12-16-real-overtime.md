# Real Overtime, Halftime Fouls and Game Badges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tied games are decided by real overtime that always finishes, team fouls reset exactly at halftime, bad stats fail clearly, and the bracket marks overtime games and buzzer beaters.

**Architecture:** All gameplay changes are in `src/functions/playGame.ts`. It returns two flags that travel inside the existing simulation response onto the winner's `TournamentTeam` entry, where `TournamentMatchup` renders a badge. The season response and the database payload don't change.

**Tech Stack:** TypeScript (strict), Next.js 14, Redux Toolkit, vitest + testing-library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-real-overtime-design.md`

## Global Constraints

- Overtime length `max(1, round(possessions / 8))`; `MAX_OVERTIMES = 10`; then one draw, below 0.5 gives the favorite 1 point, otherwise the underdog.
- Each overtime starts with one tip draw (below 0.5: favorite's ball). Fouls carry over from the second half.
- Buzzer beater: a made two or three on the last possession of the deciding period, by a winner who was tied or behind before it. Never free throws or the coin flip.
- Flags draw no random numbers.
- No database change and no migration.
- Regenerate pins only with `npx vitest run -u tests/game/draworder`. Never use `-u` on any other path.
- No `any`, `as any` or `@ts-ignore`. Read `.claude/rules/game-engine.md` first.
- Don't push or open a PR without asking.

## Review Focus

- A floor foul on the last possession, then a made shot on the replay: still a buzzer beater (Task 4).
- A shot that ties the game at the buzzer, followed by overtime: judged only on the overtime's last possession (Task 4).
- Both teams at 0% everywhere: the game ends instead of hanging (Task 3).
- A stat stored as `null` or `""`, which `+value` would turn into 0: rejected (Task 2).
- A flagged winner in its next game: no badge carried over (Tasks 4 and 5).

---

### Task 1: Reset team fouls at halftime (finding 52)

**Files:**
- Modify: `src/functions/playGame.ts` (halftime check)
- Create: `tests/game/helpers/scriptedGame.ts`
- Create: `tests/game/playGameRules.test.ts`
- Regenerate: `tests/game/draworder/__snapshots__/`

**Interfaces:**
- Produces, in `scriptedGame.ts`:
  - `buildSide(name: string, rpi: string, possessions: string, offense: Partial<TeamOffensiveStats>, defense: Partial<TeamDefensiveStats>): TeamStats`, using the team factories with `"schedule-strength": "1"`, so neither side gets a bias.
  - `playCounted(favored: TeamStats, underdog: TeamStats, rng: () => number): { result: ReturnType<typeof playGame>; draws: number }`. It throws after 5,000 draws, so a hang fails the test.

- [ ] **Step 1: Write the failing test** "team fouls reset after `halftime` possessions". Both sides: possessions `"2"` (2 per half), free-throw 1, draw-foul 1, commit-foul 1. Favorite's `cause-turnover-percentage` 0, underdog's 1 (so the favorite always turns it over).

```ts
const { result, draws } = playCounted(favored, underdog, () => 0.4);
expect([result.favoredScore, result.underdogScore]).toEqual([0, 4]);
// The underdog's one possession per half replays 6 floor fouls each time.
expect(draws).toBe(63);
```

- [ ] **Step 2: Run** `npx vitest run tests/game/playGameRules.test.ts`. Expected: FAIL, 39 draws instead of 63.
- [ ] **Step 3: Fix** the reset condition to `poss === halftime + 1`.
- [ ] **Step 4: Run** `npx vitest run tests/game`. Expected: the new test and all statistical checks pass; only the `playGame`, regular season and full run pins fail.
- [ ] **Step 5: Regenerate pins**, then confirm `git diff --stat` shows those three snapshots and not `seasonSchedule`.
- [ ] **Step 6: Commit** `fix: reset team fouls at halftime, not one possession early`.

### Task 2: Reject bad team stats

**Files:**
- Create: `src/functions/teamStatsData/requirePlayableStats.ts`; export from its `index.ts`
- Modify: `src/functions/playGame.ts` (first lines of `playGame`)
- Test: `tests/unit/functions/teamStatsData/requirePlayableStats.test.ts`, `tests/game/playGameRules.test.ts`

**Interfaces:**
- Produces: `requirePlayableStats(team: TeamStats): void`. It throws `GameDataError("playGame: team has a bad stat", { team: team.name, stat, value })` for the first bad stat.

- [ ] **Step 1: Write the failing unit tests**, checking `details` with `toEqual`:
  - accepts `buildTeamStats()`, and a team whose percentages are all `0`;
  - `it.each` over all 6 offensive and 5 defensive percentages: rejects `NaN`, `undefined`, `null`, `Infinity` and `"0.3"`;
  - `it.each` over `possessions`, `rpi`, `schedule-strength`: accepts `"70.5"` and `70.5`; rejects `undefined`, `null`, `""`, `" "`, `"abc"` and `NaN`;
  - a missing `stats-offensive` object names its first percentage with `value: undefined`.

  Build bad values with `as unknown as TeamStats`.
- [ ] **Step 2: Write the failing engine test** "throws before drawing": for a bad favorite and then a bad underdog (`three-point-percentage: NaN`), `playGame` throws `GameDataError` and the rng is called 0 times.
- [ ] **Step 3: Run both files.** Expected: FAIL, module not found, and no throw from `playGame`.
- [ ] **Step 4: Implement** and call it for both teams at the top of `playGame`. Import it directly, not through the barrel.
- [ ] **Step 5: Run** `npx vitest run`. Expected: everything passes with no pin changes. If a fixture has a bad stat, fix the fixture, not the check.
- [ ] **Step 6: Commit** `fix: reject team stats the game engine can't play with`.

### Task 3: Real overtime (finding 51)

**Files:**
- Modify: `src/constants/CONSTANTS.ts` (under "Game Stats"): `MAX_OVERTIMES = 10`, `OVERTIME_SHARE_OF_GAME = 1 / 8`
- Modify: `src/functions/playGame.ts`
- Modify: `tests/game/playGame.stats.test.ts` (`EXPECTED`, `TOLERANCE`, header)
- Test: `tests/game/playGameRules.test.ts`
- Regenerate: `tests/game/draworder/__snapshots__/`

**Interfaces:**
- Consumes: `buildSide`, `playCounted`.
- Produces: inside `playGame`, a local `playPeriod(length: number): void` used for each half and each overtime, with the foul reset between the halves; and a local `overtimes` count of periods played. Task 4 builds on both.

- [ ] **Step 1: Write the failing tests.**
  - "ends a game nobody can score in": both sides `cause-turnover-percentage` 1, constant rng. Check the draw count for each possessions value, which pins the period length, its minimum of 1 and the cap:

    | possessions | draws | rng 0.4 | rng 0.6 |
    |---|---|---|---|
    | `"1"` | 24 | 1-0 | 0-1 |
    | `"4"` | 30 | 1-0 | 0-1 |
    | `"40"` | 192 | 1-0 | 0-1 |
    | `"70"` | 332 | 1-0 | 0-1 |

  - "ends when every percentage is 0": possessions `"70"`, rng 0.4: score 1-0.
  - "fouls carry into overtime": both sides possessions `"4"`, free-throw 1, draw-foul 1, commit-foul 1, cause-turnover 0, rng 0.6: score 8-10, 152 draws.
  - "a new tip decides who starts overtime": the scripted test `[FAV, ...8 x TO, DOG, TWO]` at possessions `"4"` gives 0-2. (The favorite had the ball when regulation ended.)

  Add the script helpers to `scriptedGame.ts`. `playScript(possessions: string, ...events: readonly (readonly number[])[])` plays two identical sides, throws if the script runs out, and expects every number to be used. Both sides have two-point-attempt, two-point, three-point, free-throw and defensive-rebound 0.7; both `opp-` percentages 0.7; draw-foul and commit-foul 0.3; cause-turnover 0.5; offensive-rebound 0.

```ts
export const FAV = [0.4]; // tip to the favorite
export const DOG = [0.6];
export const TO = [0.4];
export const TWO = [0.6, 0.6, 0.6, 0.6];
export const THREE = [0.6, 0.8, 0.6, 0.6];
export const TWO_FREE_THROWS = [0.6, 0.6, 0.2, 0.05, 0.6, 0.6];
export const FLOOR_FOUL = [0.6, 0.6, 0.2, 0.6];
export const MISS_OWN_REBOUND = [0.6, 0.6, 0.6, 0.8, 0.8];
```

- [ ] **Step 2: Run** `npx vitest run tests/game/playGameRules.test.ts`. Expected: the new tests FAIL (wrong draw counts or scores, or the 5,000-draw guard).
- [ ] **Step 3: Implement** `playPeriod`, the overtime loop and the coin flip from Global Constraints, replacing the buzzer-beater loop.
- [ ] **Step 4: Run** `npx vitest run tests/game`. Expected: the new tests pass; the regular season and full run pins fail; `playGame.stats` fails on `oneScoreMarginRate` only (about 0.030 against 0.0415). Season statistics pass unchanged. Anything else failing means stop and investigate.
- [ ] **Step 5: Re-measure** with a script in the scratchpad, not the repo. `EXPECTED`: mean of seeds 11, 22 and 33 at 30,000 games. `TOLERANCE`: 4 x 1.15 x the spread of 120 independent 30,000-game runs, rounded up. Update the header's date and say why it changed. Record old and new values for the PR.
- [ ] **Step 6: Regenerate pins.** Confirm only the regular season and full run snapshots changed, then run `npx vitest run tests/game`: all pass.
- [ ] **Step 7: Commit** `feat: play real overtime instead of a one-team shootout`.

### Task 4: Flag overtime and buzzer beaters

**Files:**
- Modify: `types/utility/game.ts`, `types/tournament/TournamentGameResult.ts`, `types/tournament/TournamentTeam.ts`
- Modify: `src/functions/playGame.ts`, `src/functions/regularSeason/simulateSeason.ts`
- Modify: `src/functions/tournament/{getTournamentGameResultObj,simulateTournament,applyGameResult}.ts`
- Test: `tests/game/playGameRules.test.ts`, `tests/unit/functions/regularSeason/simulateSeason.test.ts`, `tests/unit/functions/tournament/{simulateTournament,applyGameResult}.test.ts`, `tests/unit/mappers/mapBracketToPayload.test.ts`
- Regenerate: `tests/game/draworder/__snapshots__/playGame.draworder.test.ts.snap`

**Interfaces:**
- Produces, in `types/utility/game.ts`: `interface GameFlags { overtimes: number; buzzerBeater: boolean }` and `type PlayedGame = GameResult & GameFlags`.
- `playGame` returns `PlayedGame`, with both flags always set.
- `TournamentGameResult`, `PlayinGameResult` and `TournamentTeam` gain `Partial<GameFlags>`. A key is present only when `overtimes > 0` or `buzzerBeater` is true.
- `getTournamentGameResultObj(resultObj: GameResult & Partial<GameFlags>, gameIndex, region?)` copies the flags by that rule.

- [ ] **Step 1: Write the failing engine tests** with `playScript`:

| Case | possessions, script | Score | overtimes | buzzerBeater |
|---|---|---|---|---|
| tied, makes the last shot | `"1"`: FAV, TO, TWO | 0-2 | 0 | true |
| behind, makes a three | `"1"`: FAV, TWO, THREE | 2-3 | 0 | true |
| putback | `"1"`: FAV, MISS_OWN_REBOUND, TWO | 2-0 | 0 | true |
| floor foul, then makes it | `"1"`: FAV, TO, FLOOR_FOUL, TWO | 0-2 | 0 | true |
| already ahead | `"2"`: DOG, TO, TWO, TO, TWO | 4-0 | 0 | false |
| makes it but still loses | `"1"`: FAV, THREE, TWO | 3-2 | 0 | false |
| wins on free throws | `"1"`: FAV, TO, TWO_FREE_THROWS | 0-2 | 0 | false |
| tied at the buzzer, wins overtime on its last shot | `"1"`: FAV, TWO, TWO, FAV, TWO | 4-2 | 1 | true |
| wins overtime before the last possession | `"6"`: FAV, 12 x TO, FAV, TWO, TO | 2-0 | 1 | false |
| second overtime | `"1"`: FAV, TO, TO, FAV, TO, DOG, TWO | 0-2 | 2 | true |

  Also assert `overtimes: 10, buzzerBeater: false` in Task 3's "nobody can score" test.
- [ ] **Step 2: Write the failing flow tests.**
  - `simulateSeason`: no game in `weeks` has an `overtimes` or `buzzerBeater` key.
  - `applyGameResult` and `applyPlayinResult`: with `overtimes: 2, buzzerBeater: true`, the winner's entry in the played game has both, the loser's has neither key, and the next slot holds only `team` and `seed`.
  - `simulateTournament`: over seeds 1-20, at least one result has `overtimes` and one has `buzzerBeater`; every play-in and round result's flags equal those on the winner's entry in `bracket`; no result has `overtimes: 0` or `buzzerBeater: false`.
  - `mapBracketToPayloadGames`: a game whose winner has both flags gives a row deep-equal to the same game without them.
- [ ] **Step 3: Run the five test files.** Expected: the flag tests FAIL because the fields are missing. The payload and `simulateSeason` tests already pass; after Step 4, check that each one can fail by breaking the code briefly.
- [ ] **Step 4: Implement.** Split a new outcome, `"made"`, out of `PossessionOutcome`'s `"switch"` (possession still changes). `playPeriod` remembers the score margin before its latest possession, who had the ball, and the outcome; the flag comes from the last period played. `simulateSeason` picks the six `GameResult` fields. `simulateTournament` passes play-in flags through. `scoreGame` takes the flags and sets them on the winner only.
- [ ] **Step 5: Run** `npx vitest run`. Expected: only the `playGame` pin fails. Regenerate pins and check the diff adds only `buzzerBeater` and `overtimes` lines: no score or `draws` line changes, and no other snapshot changes.
- [ ] **Step 6: Commit** `feat: flag overtime games and buzzer beaters in tournament results`.

### Task 5: Show the badge in the bracket

**Files:**
- Create: `src/components/Tournament/GameBadge.tsx`; export from its `index.ts`
- Modify: `src/components/Tournament/TournamentMatchup.tsx`
- Test: `tests/unit/components/Tournament/gameBadge.test.tsx`

**Interfaces:**
- Consumes: `Partial<GameFlags>` on the winner's `TournamentTeam`; `hasReplayStarted` from `@/store`.
- Produces: `GameBadge: React.FC<Partial<GameFlags>>`, with `data-testid="game-badge"`. It renders nothing without a flag.

- [ ] **Step 1: Write the failing tests.**
  - `GameBadge` text, ignoring the emoji: `{overtimes: 1}` is `OT`; `{overtimes: 2}` is `2OT`; `{buzzerBeater: true}` is `Buzzer beater`; `{overtimes: 2, buzzerBeater: true}` is `2OT · Buzzer beater`; `{}` renders nothing. The 🚨 is in an `aria-hidden` span.
  - `TournamentMatchup`, with a `fieldStore(0)` store and two real team names: a flagged winner shows one badge for round 1 and for a play-in game once `activateRound(1)` is dispatched, and in recap; none during `picks`; none when the winner has no flags.
- [ ] **Step 2: Run** `npx vitest run tests/unit/components/Tournament/gameBadge.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Badge classes: `absolute right-2 top-1/2 -translate-y-1/2 z-20 pointer-events-none whitespace-nowrap rounded-full px-2 text-xs leading-4 font-semibold bg-amber-400 text-slate-900`. Add `relative` to `matchup-container`. `TournamentMatchup` finds the entry with `win` and renders the badge only when `hasReplayStarted(phase)`.
- [ ] **Step 4: Run** `npx vitest run tests/unit/components tests/game`. Expected: PASS, with the bracket render snapshot unchanged.
- [ ] **Step 5: Check by eye.** Run the app against the e2e fake backend with temporary flags on several games, including one with a long team name. Take screenshots at 390px and 2400px. The badge must sit on the line, leave names, scores and pick bars readable, and not shift the layout. Revert the temporary flags and confirm `git diff` is clean of them. Show the user the screenshots.
- [ ] **Step 6: Commit** `feat: show overtime and buzzer-beater badges in the bracket`.

### Task 6: Docs and full verification

**Files:**
- Modify: `docs/DIAGNOSIS.md`: mark 51 and 52 fixed, with what was built, and reword their "not fixed" heading; note the flags aren't saved.
- Modify: `.claude/rules/game-engine.md`: overtime and foul-reset rules, the stats check, the two flags and where they stop (season response, database), and the pins regenerated by this change.

- [ ] **Step 1: Update the docs.**
- [ ] **Step 2: Run** `npx vitest run`, `npm run lint`, `npm run build`, `npx tsc --noEmit` and `npm run e2e`. Expected: all pass.
- [ ] **Step 3: Commit** `docs: record the overtime and halftime fixes`.
- [ ] **Step 4: Ask the user** before pushing or opening the PR. Draft the PR text with the deliberate gameplay change called out, the before and after tables from the spec, the old and new `EXPECTED` values, and which pins changed in which commit and why.
