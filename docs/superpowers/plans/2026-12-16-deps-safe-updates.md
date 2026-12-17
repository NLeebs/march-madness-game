# Dependency upgrades PR 1: safe updates - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In-range updates, audit fixes, modern tsconfig options and current test tools, with nothing the player sees changing.

**Architecture:** Package and config changes only. The existing suites (vitest, tsc, lint, build, Playwright e2e) are the tests; no new app code.

**Tech Stack:** npm, TypeScript, Vitest, Playwright, Next 14 (unchanged in this PR).

**Spec:** `docs/superpowers/specs/2026-12-16-dependency-upgrades-design.md`

## Global Constraints

- No `--force`, no `--legacy-peer-deps`, no `ignoreDeprecations`.
- `next`, `react`, `react-dom`, `eslint`, `eslint-config-next`, `tailwindcss`, `zod`, `@reduxjs/toolkit`, `react-redux`, `framer-motion`, `firebase` stay on their current major.
- `@types/node` stays on 22 (CI uses Node 22).
- Engine pins (`tests/game/**`) must not change.

## Review Focus

- A production build with the new tsconfig resolves every `@/` and bare `types/*` import (checked by `npm run build`, not only `tsc`).
- The Sentry tunnel and instrumentation still build (checked by `npm run build`).
- e2e layout signatures on the new Chromium: `resize.spec.ts` must pass unchanged; a changed signature is a finding, not a regeneration.
- Vitest's major bump must keep running the same test files (compare the file count before and after).
- `npm audit` after the PR: every remaining advisory is explained (fixed only by PR 2/3).

---

### Task 1: in-range updates, audit fix, browserslist

- [ ] Record the baseline: `npx vitest run` (file and test counts), `npm audit` totals.
- [ ] `npm update`, then `npm audit fix`, then `npx update-browserslist-db@latest`. Bump `package.json` floors to the installed versions for direct deps that moved.
- [ ] Run `npx vitest run`, `npx tsc --noEmit`, `npm run lint`: same counts, all pass.
- [ ] Commit `chore: in-range dependency updates and audit fixes`.

### Task 2: tsconfig options for TypeScript 6/7

**Files:** `tsconfig.json`; create `types/css.d.ts` only if TypeScript 6 still needs it.

- [ ] `target: "es2017"`, `moduleResolution: "bundler"`, remove `baseUrl`, paths `"@/*": ["./*"]`, `"*": ["./types/*"]`.
- [ ] `npx tsc --noEmit` (5.8) passes; `npm run build` passes and `next build` does not rewrite the tsconfig.
- [ ] Commit `chore: tsconfig options that TypeScript 7 keeps`.

### Task 3: test tools

**Files:** `package.json`, `vitest.config.js`, `.github/workflows/ci.yml`, `.claude/rules/e2e.md` (Playwright version in the docker command).

- [ ] Vitest 5 + `@vitest/coverage-v8` 5, `jsdom` latest, `vite-tsconfig-paths` 6, `@testing-library/jest-dom` latest; fix config for any breaking change. Same test file count, all pass; `npm run test:coverage` runs.
- [ ] `@playwright/test` latest; CI e2e job back on `ubuntu-latest` if the release supports it (drop the pin comment). Full `npm run e2e` passes locally.
- [ ] Commit `chore: upgrade vitest and playwright`.

### Task 4: docs, verify, PR

- [ ] Spec status line: PR 1 done; DIAGNOSIS finding 19: note PR 1.
- [ ] verification-before-completion: vitest, tsc, lint, build, e2e; `npm audit` remaining list in the PR body.
- [ ] Push, open PR, CI green.
