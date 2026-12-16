# Real overtime, halftime fouls, and overtime/buzzer-beater badges (findings 51, 52)

Status: approved 2026-12-16. Size: one PR from `main` (`feat/real-overtime`).

## Why

- **51:** after a tied regulation, the team with the ball shoots threes until one goes in. It wins 100% of tied games, always by 1. If its 3P% is 0 or `NaN`, the loop never ends and hangs the server request.
- **52:** team fouls reset one possession before halftime, so the halves are `halftime - 1` and `halftime + 1` possessions long.
- While changing this code, the player should be able to see which tournament games went to overtime or ended on a buzzer beater.

This is a deliberate exception to "Preserve current gameplay behavior", called out in the PR.

## Goals and non-goals

- Goal: tied games are decided by fair, real overtime periods, and every game is guaranteed to finish.
- Goal: bad team stats fail with a clear error instead of a hang or a silently wrong game.
- Goal: the bracket marks overtime games and buzzer beaters, play-in games included.
- Non-goal: any database change. The flags are not saved. A follow-up can add that.
- Non-goal: showing the flags for regular-season games.
- Non-goal: checking that stats are in a sensible range, or any other engine tuning.

## Design

### Halftime (52)
Reset fouls at `poss === halftime + 1`, so both halves have `halftime` possessions.

### Overtime (51)
- While the score is tied, play an overtime period of `max(1, round(possessions / 8))` possessions (5 minutes of a 40-minute game) with the normal `playPossession`. A floor foul replays the possession, as in regulation.
- Each period starts with a new tip (one draw; below 0.5 gives the favorite the ball). Fouls carry over from the second half.
- After `MAX_OVERTIMES = 10` tied periods, one draw decides the game: below 0.5 the favorite gets 1 point, otherwise the underdog. This guarantees an end even if neither team can score.

### Bad stats
- Before any draw, `playGame` checks every stat it uses on both teams: `possessions`, `rpi`, `schedule-strength`, and all offensive and defensive percentages.
- A missing, empty or non-finite value throws `GameDataError` with `{ team, stat, value }`. Percentages must be numbers; the other three may be numeric strings, as stored today. A real 0 is allowed.
- Consequence: one bad team fails every season for that year with the crash screen and a Sentry report. All four live seasons (2023-2026) were checked on 2026-12-16 and are clean.

### Flags
- `playGame` returns `PlayedGame`: `GameResult` plus `overtimes: number` and `buzzerBeater: boolean`. Flags use no random draws.
- **Buzzer beater:** the winner was tied or behind before the last possession of the deciding period (regulation or overtime), had the ball, and won by making a two or three on it. Free throws don't count, and neither does the coin flip.
- `simulateSeason` keeps only the `GameResult` fields, so the season response and its size don't change.
- `TournamentGameResult`, `PlayinGameResult` and the winner's `TournamentTeam` entry get optional `overtimes` and `buzzerBeater`, set only when they happened. They travel in the existing simulation response; `applyGameResult` / `applyPlayinResult` put them on the winner of the played game, never on its next-round slot.
- `mapBracketToPayloadGames` builds its rows field by field, so the flags don't reach the database. A test pins that.

### Badge
- `TournamentMatchup` shows one small pill on the line between the two teams, right-aligned: `OT`, `2OT`..., `🚨 Buzzer beater`, or both joined with ` · `. The emoji is hidden from screen readers.
- It appears with the scores (only once the replay has started), ignores clicks, and is absolutely positioned, so the layout doesn't move. Pick bars sit above and below the pair, so they don't collide.

```
┌──────────────────────────────┐
│ 4  [logo] Purdue          78 │
├──────────( 2OT · 🚨 Buzzer beater )
│ 5  [logo] Clemson         76 │
└──────────────────────────────┘
```

## Approaches

1. **Switch possession on a miss.** Smallest change, but the team with the ball still wins 60% of tied games.
2. **Paired three-point attempts.** Fair, but still a shootout that always ends by 1.
3. **Real overtime periods (picked).** Fair, realistic scores, reuses the possession code. Largest gameplay change.

## Measured effect

Throwaway copies of the engine; 600,000 games per cell, random pairs, the same random stream per game in every column.

| Real 2026 stats | Before | 52 only | 51 only | Both |
|---|---|---|---|---|
| Favorite wins | 63.75% | 63.80% | 63.86% | 63.90% |
| Mean winning score | 69.50 | 69.49 | 69.78 | 69.78 |
| Mean losing score | 57.74 | 57.74 | 57.94 | 57.94 |
| Winning score SD | 8.93 | 8.93 | 8.95 | 8.95 |
| Losing score SD | 8.67 | 8.67 | 8.91 | 8.91 |
| Margin mean / SD | 11.76 / 8.85 | 11.76 / 8.85 | 11.84 / 8.78 | 11.84 / 8.78 |
| One-point games | 8.16% | 8.16% | 5.93% | 5.93% |
| Ball team wins a tied game | 100% | 100% | 50% | 50% |
| Teams reaching 7 fouls in half 2 | 67.8% | 66.6% | 67.8% | 66.6% |

| Test fixture | Before | 52 only | 51 only | Both |
|---|---|---|---|---|
| Favorite wins | 84.65% | 84.65% | 84.77% | 84.77% |
| Mean winning score | 72.20 | 72.20 | 72.34 | 72.34 |
| Mean losing score | 50.93 | 50.93 | 51.02 | 51.02 |
| Margin mean / SD | 21.27 / 14.76 | 21.27 / 14.76 | 21.32 / 14.71 | 21.32 / 14.71 |
| One-point games | 4.10% | 4.11% | 2.95% | 2.96% |

With real stats, 2.7% of games go to overtime and about 2.2% end on a buzzer beater (made shots only): roughly 1.8 and 1.5 per 67-game tournament. The longest game seen in 1.2 million had 6 overtimes.

## Tests and pins

The existing suite was run against each variant:

| Change | Draw-order pins that change | Statistical checks |
|---|---|---|
| 52 | `playGame`, regular season, full run | pass unchanged |
| Bad-stats check | none expected | pass unchanged |
| 51 | regular season, full run | `playGame` one-point rate fails: re-measure |
| Flags | `playGame` (two new fields, same scores and draw counts) | pass unchanged |

- The schedule pin never changes. Pins are regenerated only with `npx vitest run -u tests/game/draworder`.
- For 51, re-measure `EXPECTED` and `TOLERANCE` in `playGame.stats.test.ts` with the procedure in its header. The season checks pass and stay as they are.
- New tests, written first: foul reset timing; overtime is contested, has the right length, carries fouls and repeats; the 10-overtime cap with teams that can't score; each bad-stat case; each buzzer-beater case, including free throws, coin flip and overtime; flags through play-in and rounds; the payload without flags; every badge variant.
- Full vitest, lint, `tsc`, build and e2e runs pass. The badge is checked by eye at phone and wide widths.

## Commits

1. Spec and plan.
2. Halftime fix, with its pins.
3. Bad-stats check.
4. Overtime, with its pins and re-measured expectations.
5. Flags, from `playGame` to the bracket state.
6. Badge.
7. `docs/DIAGNOSIS.md` (51 and 52 fixed) and `.claude/rules/game-engine.md`.
