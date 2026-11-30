# Step 12c - Strict Tests, e2e and the `strict: true` Flip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear the last 108 strict errors (all in `tests/` and `e2e/`), turn on `strict: true` in `tsconfig.json`, and delete the temporary ratchet and the `strictNullChecks`-only db-types config.

**Architecture:** Type-only edits to test code (no assertion, expected value, seed or pin changes), then a config flip that makes the root `npx tsc --noEmit` the single strict check. The ratchet (`scripts/typecheck/`, `tsconfig.strict.json`) and `tsconfig.db-types.json` become redundant and are removed with their npm scripts and CI steps.

**Tech Stack:** TypeScript 5, vitest, Playwright, Next.js 14 (`next build` type-checks too), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-25-step12-incremental-strict-design.md` (section "12c - tests, e2e, flip", plus "Test code" and "Anti-goals").

## Global Constraints

- No gameplay changes. Engine characterization tests (`tests/game/`), the bracket render snapshot and e2e keep passing with the same assertions, expected values and pins. No pin regeneration.
- Test files may get type-only edits: typed keys, factories in place of `{}` casts, narrowing helpers, and `!` on values the test has just produced or asserted. "If making a test compile seems to need a changed expectation, stop: that is a behavior question, not a type fix."
- No `any`, `as any`, `// @ts-ignore` / `@ts-expect-error` to silence errors.
- No change to the `"*": ["types/*"]` path alias, no dependency upgrades, no new lint rules.
- Run `npx tsc` / `npx vitest` only after `npm ci` (node_modules present).
- DIAGNOSIS roadmap row 12 is updated in this PR (no docs-only PRs).

## Review Focus

- **`next build` type-checks under strict, including `.next/types/**`**, which the ratchet ignored (12a deferred minor). The flip must pass `npm run build` and then `npx tsc --noEmit` with `.next/types` present. Pinned by Task 2 Step 3.
- **Nullability drift in the DB models must still fail CI** once `tsconfig.db-types.json` is gone. Pinned by Task 2 Step 5 (temporary drift, expect root `tsc` to fail, revert).
- **`expectTypeOf` pins in `tests/unit/hooks/useMadnessPrep.test.tsx`** were only checked non-strict (12a deferred minor). The root strict `tsc` now covers them; Task 2 Step 3 covers it.
- **A `!` added to a test that hides a real missing value**: if a vitest run after Task 1 fails with `Cannot read properties of undefined`, that is a behavior question; stop and report, don't reshape the test. Task 1 Step 4.
- **CI referencing a deleted script**: `.github/workflows/ci.yml` must not call `typecheck:strict` or `typecheck:db-types`. Task 2 Step 6 greps for leftovers.

---

### Task 1: Make `tests/` and `e2e/` strict-clean

Measured 2026-11-30 (`npx tsc --noEmit -p tsconfig.strict.json`): 108 errors, 101 of them TS18048 (an optional region/champion key on `RegionPicks`, `TournamentRoundMatchups` or `BracketMatchups["champion"]`). Those types are optional at the source on purpose (each round holds different regions), so tightening them is not an option; fix at the test use site.

| File | Errors |
|---|---|
| `tests/unit/functions/tournament/picks.test.ts` | 27 (one TS7053 at line 68) |
| `tests/game/tournamentSlice.test.ts` | 25 |
| `tests/game/picksAndScoring.test.ts` | 25 (TS2532 at 93, TS7053 at 292) |
| `tests/unit/functions/tournament/applyGameResult.test.ts` | 22 |
| `tests/unit/e2e/simulationRequest.test.ts` | 4 |
| `e2e/checks/results.ts` | 2 (lines 111-112) |
| `tests/unit/functions/tournament/layout/roundButtonState.test.ts` | 1 |
| `tests/game/helpers/runGame.ts` | 1 (line 161) |
| `e2e/dashboard.spec.ts` | 1 (line 38) |

**Files:** Modify the nine files above. No new files.

**Interfaces:**
- Consumes: `requireConferenceMap(teamStats: ConferenceMap | undefined): ConferenceMap` from `src/functions/teamStatsData` (barrel).
- Produces: nothing new; Task 2 relies on `npx tsc --noEmit -p tsconfig.strict.json` reporting 0 errors.

Fix rules for this task:
- TS18048 / TS2532 on a value the test just built or produced (`next.picks.roundTwoPicks.west`, `s.roundOneMatchups.playin`, `state.tournament.champion.champion` ...): add `!` at the access.
- TS7053 (`picks.test.ts:68`, `picksAndScoring.test.ts:292`): type the `cases` array (or the destructured parameters) so `key` is the picks/matchups key union and `region` is `TournamentRegion` (from `@/types`), instead of `string`. Then add `!` for the optional region if still needed.
- `runGame.ts:161`: `teamStats: requireConferenceMap(state.teamStats.teamStats)`. The helper drives a full game, so missing stats is a crash either way; this keeps the same path and gives a clear error.
- `e2e/dashboard.spec.ts:38`: widen the tuple type to `[string, number | null][]`. The assertion (`String(value)`) and fixture stay as they are.

- [ ] **Step 1: Record the baseline**

Run: `npx tsc --noEmit -p tsconfig.strict.json 2>&1 | grep -c "error TS"`
Expected: `108`

- [ ] **Step 2: Apply the type-only fixes file by file, per the rules above**

- [ ] **Step 3: Strict check is clean**

Run: `npx tsc --noEmit -p tsconfig.strict.json 2>&1 | grep -c "error TS"`
Expected: `0`
Also: `npx tsc --noEmit` exits 0 (non-strict, unchanged).

- [ ] **Step 4: Tests unchanged and green**

Run: `npx vitest run`
Expected: all pass, same test count as on `main`. Then check the diff touches no expectations:
`git diff -U0 tests e2e | grep -E "^[-+].*(toBe|toEqual|toMatch|toHave|toContain|seed|PIN)" `
Expected: every hit is a line whose only change is an added `!` or a type annotation (review each one).

- [ ] **Step 5: Commit**

```bash
git add tests e2e
git commit -m "refactor(tests): make tests and e2e strict-clean (type-only)"
```

---

### Task 2: Flip `strict: true`, delete the ratchet and db-types config, update docs

**Files:**
- Modify: `tsconfig.json` (`"strict": true`)
- Delete: `tsconfig.strict.json`, `tsconfig.db-types.json`, `scripts/typecheck/` (`ratchet.ts`, `strictRatchet.ts`, `strictPaths.json`), `tests/unit/scripts/strictRatchet.test.ts` (and `tests/unit/scripts/` if empty)
- Modify: `package.json` (remove `typecheck:db-types` and `typecheck:strict` scripts; keep `tsx`, other scripts may use it)
- Modify: `.github/workflows/ci.yml` (remove the `typecheck:db-types` step at ~line 47 and the ratchet step with its comment at ~lines 49-52; the `npx tsc --noEmit` step stays and is now strict)
- Modify: `CLAUDE.md`, `.claude/rules/database.md:26`, `docs/DIAGNOSIS.md` (lines ~76, 171, 199)

**Interfaces:**
- Consumes: Task 1's clean strict state.
- Produces: `npx tsc --noEmit` is the strict check; nothing else references the deleted scripts.

- [ ] **Step 1: Flip and delete**

Set `"strict": true` in `tsconfig.json`; delete the files listed above; remove the two npm scripts and the two CI steps.

- [ ] **Step 2: Docs**

- `CLAUDE.md` commands: drop the `typecheck:db-types` and `typecheck:strict` lines. Conventions: replace the `strict: false` bullet with: "TypeScript with `strict: true`. No `any`, `as any` or `@ts-ignore`. In production code use `!` only where an invariant guarantees the value; prefer a small accessor that throws `GameDataError` (`src/functions/tournament/requireBracketData.ts`, `src/functions/teamStatsData/requireTeamStats.ts`). Tests may use `!` on values they just produced."
- `.claude/rules/database.md:26`: the drift test is type-checked by the repo-wide strict `npx tsc --noEmit` (CI), which catches `| null` differences; remove the `typecheck:db-types` / `strict: false` wording.
- `docs/DIAGNOSIS.md`: line ~76, point the drift-test check at the root `tsc`; finding 15, append "**Fixed in 12c:** `tests/` and `e2e/` strict-clean (type-only), `strict: true` in `tsconfig.json`; ratchet and `tsconfig.db-types.json` removed."; roadmap row 12 marked done (12c: tests/e2e, flip, ratchet removed).

- [ ] **Step 3: Build and type-check with `.next/types` present**

Run: `npm run build` then `npx tsc --noEmit`
Expected: build succeeds; `tsc` exits 0 (covers `.next/types/**` and the `useMadnessPrep` `expectTypeOf` pins under strict). If `.next/types` reports errors, fix them at source per the spec's fix order; don't exclude the folder.

- [ ] **Step 4: Lint and tests**

Run: `npm run lint` and `npx vitest run`
Expected: lint clean; all tests pass (count = Task 1's count minus the deleted `strictRatchet.test.ts` cases).

- [ ] **Step 5: Prove nullability drift still fails**

Temporarily make one nullable field non-null in a model under `models/appStatsData/` that `tests/unit/models/databaseTypes.test.ts` covers (e.g. change a `number | null` alias to `number`).
Run: `npx tsc --noEmit`
Expected: FAIL with an error in `tests/unit/models/databaseTypes.test.ts`. Revert (`git checkout -- models`), rerun, expect exit 0.

- [ ] **Step 6: No leftovers**

Run: `git grep -nE "typecheck:strict|typecheck:db-types|tsconfig\.strict|tsconfig\.db-types|strictPaths|strictRatchet" -- ':!docs/superpowers'`
Expected: no output.

- [ ] **Step 7: e2e**

Run: `npm run e2e`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "refactor: turn on strict and remove the strict ratchet (step 12c)"
```
