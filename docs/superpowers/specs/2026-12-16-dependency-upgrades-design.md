# Dependency upgrades (finding 19)

Status: approved 2026-12-16 (option 1, three PRs). PR 1 built and merged 2026-12-17 (#40). PR 2 built and merged 2026-12-17 (#41). PR 3 detailed, approved and built 2026-12-18. Size: three PRs from `main`, in order.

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

### PR 3: platform (`chore/deps-platform`)
Next 16, React 19, `eslint-config-next@16` + ESLint 9/10 flat config (the `next lint` script goes), TypeScript 6. Async `params` in 21 route handlers and async `cookies()` in `supabaseServer.ts`, `middleware.ts` -> `proxy.ts` (Node runtime), `experimental.instrumentationHook` removed, `next/image` defaults reviewed. Next 16 builds with Turbopack by default; Sentry's build plugin must work with it, else `--webpack`. Fixes the Geologica font error.

Detailed 2026-12-18, after a recon run of the new lint setup on a scratch copy of `main` (39dd99b):

**Versions** (latest on 2026-12-18): `next` and `eslint-config-next` 16.5.x, `react`/`react-dom` 19.3.x with `@types/react`/`@types/react-dom` 19, `typescript` 6.0.x (the config's `typescript-eslint` peer is `<6.1`), `eslint` 9.39.x.
- ESLint 10 is ruled out for now: `eslint-plugin-react` (pulled in by `eslint-config-next`) accepts ESLint up to `^9.7`, and forcing it would need `--legacy-peer-deps` (anti-goal). ESLint 9 is still maintained. Moving to 10 waits for that plugin.

**Lint setup.**
- `eslint.config.mjs` extends `eslint-config-next/core-web-vitals` (flat config), ignores build and report output (`.next`, `coverage`, `playwright-report`, `test-results`, `next-env.d.ts`), and replaces `.eslintrc.json`. `npm run lint` becomes `eslint .`; CI keeps calling `npm run lint`. CLAUDE.md's command line and DIAGNOSIS's tooling table say so.
- `next lint` only looked at app folders; `eslint .` covers the whole repo, including `tests/` and `e2e/`. The recon found 30 problems:
  - 21 `react-hooks/rules-of-hooks` errors that are false alarms: `tests/unit/hooks/queryHooks.test.tsx` calls hooks inside a plain `call` function (handed to `renderHook`), and `e2e/support/test.ts` calls Playwright's fixture `use()`, which the rule takes for React's `use`. Fix them at the source (in the hook test, name the wrapper so it reads as a hook, or call the hooks inside the `renderHook` callback; in the e2e fixtures, rename the fixture's `use` parameter). Turn the rule off only for `e2e/**` if renaming isn't enough, since nothing there is React. No blanket disables in app code.
  - 1 `react/display-name` in `tests/unit/components/Tournament/bracketRender.test.tsx`: name the component.
  - 1 anonymous default export in the new `eslint.config.mjs`: assign the array to a const first.
  - 1 warning, `@next/next/no-location-assign-relative-destination`, in `CrashScreen.tsx`. The full page load of `/` is deliberate (CLAUDE.md: the crash screen must work when the app's router can't), so keep it with a one-line disable comment that gives that reason. (Builder's call.)
  - **6 `react-hooks/set-state-in-effect` errors in app code, fixed in this PR (user's choice, 2026-12-18), as their own commit:**
    - `src/hooks/useMediaQuery.ts`: read the media query with `useSyncExternalStore` (server snapshot `false`, as today's first render). Keep the old-Safari `addListener` fallback.
    - `src/components/Dashboard/Dashboard.tsx`: the selected year becomes derived, the player's choice if they made one, else the latest year. No effect.
    - `src/components/General/NavigationBar.tsx`: the login dialog closes when a user appears, and only then: keep the state, and close it during render when `user` changes from none to someone (React's "adjust state when a prop changes" pattern, tracking the previous user). That covers logins from any path (form, another tab), and logging out never reopens the dialog by itself. A plain derived `open && !user` is rejected because the dialog would pop open again on logout. (Builder's call, after the builder check.) The pin test covers both: it closes on login, and it stays closed after logout.
    - `src/components/UI/StartScreen.tsx` (three effects: default to the latest year, follow `tournamentYearId` and reset when it clears, copy fetched team stats into local state): restructure so the year and stats are derived during render or set in the event that causes them, keeping only effects that dispatch to Redux. The order and number of Redux dispatches when a game starts must not change: `loadingStarted` when the tournament year clears, and the stats/schedule/records config once per loaded year.
    - Each gets a unit test first that pins today's behaviour (which value shows, when the dialog closes, which actions are dispatched and how many times), so the refactor is checked against the old code. The e2e suite plays the game start on every project.

**Next 16 code changes.**
- Route handlers: the 21 under `app/api/**/[param]` take `{ params }: { params: Promise<{...}> }` and `await` it. The `handleApiError` path label uses the awaited values. The integration tests in `tests/integration/` pass `params` as a promise.
- `infrastructure/db/supabaseServer.ts`: `cookies()` is awaited inside the cookie callbacks (`async getAll() { return (await cookies()).getAll(); }`, same for `setAll`), which `@supabase/ssr` accepts (`GetAllCookies` may return a promise). `createSupabaseServerClient` stays synchronous, so the repositories, which create the client in their constructors, and their ~25 call sites and mocks don't change. (Builder's call, after the builder check: making the function async would need a factory or an injected client in every use case, for no gain.) A test checks the client reads and writes cookies through the awaited store. Add the comment deferred from PR 2: route handlers can't set the no-cache headers `setAll` is handed, and the proxy has already refreshed the session.
- `middleware.ts` -> `proxy.ts`, exported function `proxy`, same matcher. Proxy runs on the Node runtime. `tests/unit/middlewareMatcher.test.ts` and CLAUDE.md's mentions of `middleware.ts` follow the rename.
- `next.config.js`: drop `experimental.instrumentationHook` (instrumentation is on by default).
- `next/image` (4 components): check the rendered images still look the same. Next 16 changed defaults (image quality list, local images with query strings, minimum cache TTL). Configure only what a check shows changed.
- Build: Turbopack is the default for `next build` and `next dev`. Keep it if `@sentry/nextjs` builds and uploads source maps with it (Vercel build log shows the upload), else add `--webpack` to the build scripts and say why in a comment.
- `next-env.d.ts` and the `tsc` step in CI: follow whatever Next 16 generates (it may write a different routes types file). The note in CLAUDE.md about the two expected CSS-module errors is updated if it no longer holds.
- Geologica: the build log no longer shows "Failed to find font override values". Checked on the build output.

**React 19.**
- Types: fix what `@types/react` 19 reports (`useRef` needs an argument, the global `JSX` namespace moved to `React.JSX`, ref callbacks must not return a value). No `any` or `@ts-ignore`, as always.
- `forwardRef` in the shadcn primitives still works in React 19. Leave it.
- Every runtime dependency must accept React 19 without `--legacy-peer-deps`. If one doesn't, upgrade it, else stop and report.

**PR 2 leftovers.**
- `AnyAction` -> `UnknownAction` in `PlayTournamentGames.tsx`, `PlayRegularSeasonGames.test.tsx`, `tests/game/helpers/fullRun.ts`, `tests/game/helpers/renderWithStore.tsx`.
- `supabaseServer.ts` comment (above).
- `tests/unit/formSchemas/formSchemas.test.ts` pins the password rule's message (`PASSWORD_REGEX`).

**Wide e2e flake** (main CI run 50169485630, 2026-12-17: `wide.spec.ts:33` saw team buttons in round 2 and the Sweet Sixteen overlap by 152 px while the columns were still animating):
- `GamePage.checkNoOverlap` waits for `waitForLayoutToSettle(page)` before asserting, so every caller (`wide.spec.ts`, `game-flow.spec.ts`) waits for still columns.
- Sabotage check (`.claude/rules/e2e.md`): with a real overlap forced in the app, the wide test still fails on the overlap check. Revert, confirm `git diff` is clean.
- Flake check: `npx playwright test e2e/wide.spec.ts --project=wide --repeat-each 10` passes locally, and the PR's CI e2e run passes.

**Done when:**
- `npm audit` shows no advisory an upgrade can fix (the next/postcss and ESLint 8 chains are gone); any left has a reason in finding 19.
- Unit tests, `tsc`, `npm run lint` (no errors, no warnings without a reason), `npm run build` (no font warning) and the full `npm run e2e` pass. The engine pins are unchanged.
- The Vercel preview plays a full game, logs in, and saves nothing (preview rule). After merge, production plays and saves a bracket, and Sentry still receives a test crash report from the browser, through `/monitoring`.
- This doc's status line and finding 19 record PR 3 as built. CLAUDE.md says Next.js 16.

- As built: fixes that work on the old stack came first, so their tests pinned the old code. The start screen's pin tests load data after mount, as the real queries do; with the years already cached the old screen left the year empty (its two effects cancelled out), and the derived year fixes that (pinned). `next build` rewrote `tsconfig.json` (`jsx: react-jsx`, `.next/dev/types` include). `req.ip` is gone from `NextRequest`; it was always undefined on the Node runtime, so the rate limiter's key doesn't change. Sentry 11 builds with Turbopack (source maps upload after the compile step), so no `--webpack`. The engine test helpers keep `AnyAction` (the pins must not change). The images need no config (local paths, default quality). `npm audit`: 0 vulnerabilities.

**Review focus for PR 3:** game start after the `StartScreen` refactor (dispatch count and order), session cookies through the proxy on Node, the server client reading cookies through the awaited store (logged-in API calls still see the session), Sentry under Turbopack, and the dashboard's default year.

## Left to the builder
Exact versions, codemods vs hand edits, and the order inside each PR. Each PR updates this doc's status line and finding 19 in `docs/DIAGNOSIS.md`.
