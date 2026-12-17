# Dependency upgrades (finding 19)

Status: approved 2026-12-16 (option 1, three PRs). PR 1 built and merged 2026-12-17 (#40). PR 2 built 2026-12-17. Size: three PRs from `main`, in order.

## Why

- `npm audit` (2026-12-16): 40 vulnerabilities, 32 in production dependencies (5 critical), including `next` itself. Next 14 is unsupported; Next 15 gets security fixes only until 2027-01-31.
- Drift (finding 19): `eslint-config-next@13.4.7` with `next@14`, Redux Toolkit 1.x, ESLint 8, React 18.2.
- Build log: `Failed to find font override values for font Geologica`. Next 14's metrics table has the font only as `geologicaRoman`, so the size-matched fallback is never generated and text can shift when the font loads. Next 16's table has `geologica`.
- Editors on TypeScript 6 report three tsconfig deprecations (`target: es5`, `moduleResolution: node`, `baseUrl`) that stop working in TypeScript 7.

## Goals, non-goals

- Goal: no known vulnerabilities that an upgrade can fix; every dependency on a supported major.
- Goal: gameplay, layout and saved data unchanged. Tests, e2e and the engine pins stay green; any pin change needs a reason.
- Non-goal: Tailwind 4 (could change how every screen looks; Tailwind 3 has no advisories). A separate project.
- Non-goal: moving team stats off Firebase (separate, see the team-stats note). Firebase is only upgraded.
- Non-goal: TypeScript 7. `typescript-eslint` (via `eslint-config-next@16`) supports TypeScript `<6.1`.
- Anti-goal: silencing warnings instead of fixing them (`ignoreDeprecations`, `--legacy-peer-deps`, audit exceptions without a reason).

## Approaches

1. **Three PRs: safe updates, library majors, platform (picked).** Each PR is small enough to test and deploy alone, and a break points at one group.
2. **Next first.** Closes the Next advisory sooner, but `react-redux@8` and `framer-motion@10` only accept React 18, so they would have to come along, making that PR the largest.
3. **One PR.** One round of testing, but a failure is hard to trace.

## The three PRs

### PR 1: safe updates (`chore/deps-safe-updates`)
- Every in-range update (`npm update`) and `npm audit fix` (no `--force`).
- Browserslist data (`update-browserslist-db`).
- tsconfig: `target: es2017`, `moduleResolution: bundler`, no `baseUrl` (paths made relative: `"@/*": ["./*"]`, `"*": ["./types/*"]`). Checked on 2026-12-16: TypeScript 5.8 type-checks clean with them. On TypeScript 6 the deprecations go away. TypeScript 6 also reports `TS2882` on the two `globals.css` side-effect imports. A CSS module declaration fixes that.
- Test tools: Vitest 5 (+ coverage-v8, jsdom, vite-tsconfig-paths), Playwright latest (CI's `ubuntu-24.04` pin is lifted if the new release installs on `ubuntu-latest`), `@testing-library/jest-dom`, `@types/node` stays on 22 (CI runs Node 22).
- Nothing the player sees changes.
- As built: Vite 8 compiles test JSX with oxc, which follows tsconfig's `jsx: "preserve"`, so `vitest.config.js` sets `oxc.jsx.runtime: "automatic"`. Vitest 4+ mocks made from an arrow function can't be called with `new`, so the repository mocks use `function () { return {...} }`. Tests import `@testing-library/jest-dom/vitest` (jest-dom 8 types Vitest 5's `Assertion`). jsdom 31 (unlike 26) drops invalid CSS like a browser, so the start-button test expects no transform before the first mouse move (the component writes `rotate(deg)`, which browsers ignore). recharts 3.11 types tooltip labels as `ReactNode`. React 18.3 and Tailwind 3.4 came in as in-range updates. `@playwright/test` stays pinned exactly.

### PR 2: library majors
Redux Toolkit 2 + react-redux 9, framer-motion (latest), zod 4 + `@hookform/resolvers`, Firebase, uuid, dotenv, lucide-react, `@supabase/ssr`. React 19 needs the first two before PR 3.
- As built: every firebase 13 release requires Node >=24.12, and only firebase >=13.4.1 is free of the Firestore/gRPC advisories, so the user chose (2026-12-17) to move to Node 24: `engines.node` is `^24.15.0` (a caret, so Vercel can't pick a newer, untested major), CI and the migration deploy use Node 24, `@types/node` 24. zod 4's `.uuid()` also checks the RFC 9562 version and variant, which would reject ids zod 3 accepted (the `11111111-…` fixtures), so ids use `z.guid()`; form messages and id acceptance are pinned by tests. RTK 2's typing needs the root reducer built with `combineReducers` (RootState comes from it). `@supabase/ssr` 0.10+ hands `setAll` no-cache headers for responses that set auth cookies; the middleware sets them (route handlers can't, and the middleware has already refreshed the session). framer-motion, lucide, uuid and dotenv needed no code changes.

### PR 3: platform
Next 16, React 19, `eslint-config-next@16` + ESLint 9/10 flat config (the `next lint` script goes), TypeScript 6. Async `params` in 21 route handlers and async `cookies()` in `supabaseServer.ts`, `middleware.ts` -> `proxy.ts` (Node runtime), `experimental.instrumentationHook` removed, `next/image` defaults reviewed. Next 16 builds with Turbopack by default; Sentry's build plugin must work with it, else `--webpack`. Fixes the Geologica font error.

## Left to the builder
Exact versions, codemods vs hand edits, and the order inside each PR. Each PR updates this doc's status line and finding 19 in `docs/DIAGNOSIS.md`.
