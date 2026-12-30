# March Madness Game

A Next.js 16 (App Router, React 19) game: simulate a college basketball regular season, seed a 68-team tournament, let the player make bracket picks, simulate the tournament, and score the bracket. Results persist to Supabase and feed stats dashboards. Deployed to Vercel on every push to `main`.

See `docs/DIAGNOSIS.md` for the current health assessment and improvement roadmap.

## Commands

```bash
npm run dev            # local dev server (needs .env.local, see below)
npm run build          # production build (also generates next-env.d.ts)
npm run lint           # eslint . (flat config eslint.config.mjs, eslint-config-next core-web-vitals; lints tests and e2e too)
npm test               # vitest in watch mode
npx vitest run         # single run - use this from Claude / CI
npx vitest run tests/unit/useCases/team/getTeamById.test.ts   # one file
npm run e2e            # Playwright e2e (npx playwright test); first run builds the app (~40 s); full run ~4 min
npx tsc --noEmit       # type-check
npm run db:types         # regenerate types/database.ts (local DB must be running)
npm run db:types:check   # fail if types/database.ts is stale (runs in CI)
npm run stats:sync-teams -- --season 2027   # team registry vs CBBD: dry run and report against the hosted project; --local, --write (hosted also needs --confirm-project <ref>)
npm run stats:refresh -- --season 2027      # create the season if it is the current one and missing, sync teams, compute, check and publish its stats; same flags, dry run by default; exit 0 done, 2 held as a draft, 1 stopped or failed
npm run stats:report -- --season 2027       # list snapshots, or read one with --snapshot <id>
npm run stats:publish -- --snapshot <id>    # publish a held draft; dry run by default
npm run stats:scheduled                     # what the daily GitHub job (.github/workflows/team-stats.yml) runs: publishes what is due, reports problems in one issue, keeps the "Admin to-do" issue; hosted only, shows only without --write
```

Always use `npx vitest` / `npx tsc` *after* `npm ci` - if `node_modules` is missing, `npx tsc` silently installs an unrelated package named `tsc`.

## Environment

`.env.local` (gitignored) needs: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server only - never import `supabaseServiceRole.ts` from client code), `NEXT_PUBLIC_APP_URL`, optional `NEXT_PUBLIC_STAGING_URL`, `GAME_SIGNING_SECRET` (server only, at least 32 chars, a separate value per environment, never `NEXT_PUBLIC_`; it signs the field token, and when it is missing every new game crashes with a 500), `NEXT_PUBLIC_BROWSER_ANON_KEY` (localStorage key for the anonymous player id, required by `src/utils/getAnonUserId.ts`; e2e sets it in `playwright.config.ts`), and optional `NEXT_PUBLIC_SENTRY_DSN` (crash reports; unset = Sentry off, which is how dev, CI and e2e run). `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are set only in Vercel's build env, for source-map upload; builds without them skip the upload. Vercel sets `VERCEL_ENV`, `VERCEL_URL` and `VERCEL_BRANCH_URL` itself: the deployment's own hosts pass the origin check (`utils/api/allowedOrigins.ts`, exact origin match), and on a preview (`VERCEL_ENV=preview`, which shares the production database) the tournament is played and scored but not saved (`bracketId: null`). Tests stub Supabase env vars in `src/test-setup.ts` and never hit a real database. `CBBD_API_KEY` (CollegeBasketballData.com) is used by the stats pipeline (`pipeline/`) only: never `NEXT_PUBLIC_`, never read by the app. The scheduled job reads its secrets `CBBD_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` and its variable `SENTRY_DSN` from the GitHub environment `team-stats` (limited to `main`).

## Architecture

Layered, roughly clean-architecture. Dependencies point downward only:

```
app/                 Next.js routes. app/page.tsx = the game. app/(private)/ = auth-gated pages. app/api/** = route handlers.
  -> application/    useCases/<domain>/<Verb><Noun>.ts (one exported fn per file, re-exported from index.ts) + mappers/
    -> infrastructure/db/   <Domain>Repository classes wrapping Supabase queries/RPCs
      -> models/     DB row types (models/appStatsData/*Supabase.ts, aliases of generated types/database.ts) and team-stat shapes
types/               Game/domain types (tournament, regular season) + generated database.ts (import as @/types/database). tsconfig maps bare imports "*" -> types/*
store/               Redux Toolkit slices for the in-browser game state machine
src/components/      React UI, grouped by game phase (RegularSeason, Tournament, Dashboard, General, UI)
src/hooks/           TanStack Query hooks (one per API endpoint) + form/auth hooks
src/functions/       Pure-ish game logic: playGame.ts (possession sim engine), seeding, regular season helpers
utils/               Server-side: errorHandling/ (AppError hierarchy, handleApiError, middleware), api/ (auth, origins), supabase/
```

Import alias `@/` = repo root (e.g. `@/src/components`, `@/store`, `@/application/useCases`).

### Two kinds of state
- **Game state** lives in Redux (`store/`). The game is a client-side state machine driven by `phase` in `appStateSlice` (`start -> startExit -> seasonEnter -> regularSeason -> selectionSunday -> picks -> playin -> rounds -> recap`) plus `currentRound` (set only in `rounds`). `App.tsx` renders off the phase; checks that cover several phases use the helpers in `store/gamePhase.ts`. The moves from `start` to `selectionSunday` are guarded in the slice: each applies only from the phase before it, so a late timer can't pull the player back. The season and Selection Sunday are played by the server (`POST /api/season`); the browser replays `regularSeasonRecords.season` game by game.
- **Server data** (years, stats, dashboards) goes through TanStack Query hooks in `src/hooks/` built on `useApiQuery` (GET `/api/...` via `apiGet`). Query keys are `[camelCaseName, ...params]`.

### Crashes
`GameErrorBoundary` (around the game in `app/page.tsx`), `app/error.tsx` and `app/global-error.tsx` render `CrashScreen` ("Something went wrong", button does a full load of `/`) and report through `src/utils/crashReporting` (`reportCrash`, never throws) to Sentry, which emails the developer. Sentry is initialized in `instrumentation-client.ts` / `instrumentation.ts` from `sentryInitOptions` (no personal or request data, no tracing). Browser reports go to `/monitoring` (`SENTRY_TUNNEL_PATH`, set as `tunnel` in `instrumentation-client.ts`, served by `serveTunnelIntegration` on the Node server, excluded from the `proxy.ts` matcher); in Vercel builds `withSentryConfig` rewrites Sentry envelope requests (`content-type: application/x-sentry-envelope`) to `app/sentry-tunnel/route.ts`, which forwards only envelopes for our own DSN. Import `CrashScreen` and its `Button` directly, not through barrels, so the crash pages load even when the rest of the app can't. Game logic that rejects bad data throws `GameDataError(message, details)`; `details` (team, conference, counts) shows up as fields on the Sentry event. Errors in event handlers, timers and promises are not caught by the boundaries; a failed tournament request is rethrown during render (`useMutation` `throwOnError`) so the boundary catches it.

### Adding an API endpoint (follow the existing pattern)
1. Repository method in `infrastructure/db/<Domain>Repository.ts` - throw `new Error("Failed to ...: " + error.message)` on Supabase error. Repositories read with the session client (`createSupabaseServerClient`), so RLS applies (public reference data that is cached, today `years`, `rounds` and team stats, passes the cookie-less `createSupabaseAnonClient()` instead; a route that answers with `Cache-Control: public`, today `years` (cache key `["years", "v2"]`: bump it when the shape changes, entries outlive a deploy) and `rounds`, is left out of the `proxy.ts` matcher so a refreshed session cookie never rides on it); only `BracketPersistenceRepository`, `RateLimitRepository`, `TeamRegistryRepository` and `TeamStatSnapshotRepository` (the last two pipeline-only, never imported by the app) use service role (rules in `.claude/rules/database.md`).
2. Use case `application/useCases/<domain>/Get<Thing>.ts`, export from the domain `index.ts`.
3. Route `app/api/<path>/[param]/route.ts`: `try { ... return NextResponse.json(data, {status: 200}) } catch (e) { return handleApiError(e, "<path>") }`. Call `authorizeUserAccess(userId)` for any user-scoped route, and `requireSignedIn()` (401 `SIGN_IN_REQUIRED`; both answer 503 `AUTH_UNAVAILABLE`, reported to Sentry, when Auth fails rather than saying logged out) first in any dashboard-only route: the dashboard page is hidden from logged-out players only in the browser.
4. Hook `src/hooks/use<Thing>.ts`: `return useApiQuery<ResultOf<typeof getThing>>([camelCaseName, ...params], path, "fetch <thing>", { enabled: !!param })` (`import type` the use case; if the route wraps the result, type the wrapper instead). It throws `apiError` (server's reason) on `!response.ok`. A query that fails with 401 `SIGN_IN_REQUIRED` or `UNAUTHORIZED_USER_ACCESS` signs the player out locally with a toast (`createQueryClient` -> `src/utils/endExpiredSession.ts`, imported directly, not through the `src/utils` barrel: `app/global-error.tsx` reaches that barrel through `CrashScreen`'s `Button` (`cn`) and must load even when the Supabase client can't).
5. Tests: unit test for the use case (mock the repository with `vi.mock`) in `tests/unit/useCases/<domain>/`, integration test for the route (mock the use case) in `tests/integration/`. Build fixtures with `tests/factories/` (`buildX(overrides)`).

Note: `utils/errorHandling` still exports an `apiHandler` / `withErrorHandling` wrapper, but no route uses it - routes use explicit try/catch + `handleApiError`. Follow the routes.

### Persisting a bracket
`PlayTournamentButton` (picks lock) -> `usePlayTournament` (`useMutation`) -> `POST /api/bracket/simulation` (strict zod `SimulationRequestSchema`, origin-checked, then the field token is verified, then rate-limited per IP plus a site-wide daily cap in Postgres (`utils/api/rateLimit.ts`; 429 `RATE_LIMIT_EXCEEDED` -> toast, never the crash screen, and so does any other 429; forged tokens spend no Postgres budget, only the in-memory burst limit that runs before the body is read; the site-wide cap counts saved brackets, via `countSavedBracket` after the save); the request carries `fieldToken` (from `POST /api/season`, HMAC-signed, valid 24 h) instead of `yearId`/`field`; identity from the cookie session via `utils/api/getSessionUserId.ts`, else body `anonUserId`) -> `playTournament` use case (verifies the token first and takes field, year and stats snapshot from it (v1 tokens have no snapshot and use the year's latest), then validates picks, throws `ValidationError` -> 400; `simulateTournament` plays the tournament and scores it with the DB points; `mapBracketToPayloadGames`) -> `BracketPersistenceRepository.persistBracket` (service role) -> `persist_bracket` RPC (one transaction: `user_brackets`, `tournament_games`, `user_picks`). The response (`playin`, `rounds`, `roundPoints`, `score`, `bracketId`) is stored in `tournament.simulation`; `PlayPlayinGames` / `PlayTournamentGames` only replay it, and a failed request throws into `GameErrorBoundary` (`CrashScreen`). The browser never simulates the tournament or sends a score. Logged-out players get an `anon_user_id` from `src/utils/getAnonUserId.ts`.

## Database (Supabase / Postgres)

Schema, migrations, generated types, DB tests and the stats schema are in `.claude/rules/database.md`. Never break these:

- Never run writes, migrations, or destructive SQL against the hosted project without explicit confirmation. → `.claude/rules/database.md`
- Migrations auto-apply to production on merge to `main`, so each must work with the currently deployed app code. → `.claude/rules/database.md`
- After every migration, regenerate `types/database.ts` with `npm run db:types` and commit it; CI fails otherwise. → `.claude/rules/database.md`

## Rule index

Rules load automatically when you touch matching files. Before designing or planning a change, read the rule files for every topic it touches.

| Topic | Rule file | Loads when you touch |
|---|---|---|
| Database: schema, migrations, generated types, DB tests, stats schema, hosted-project safety | `.claude/rules/database.md` | `supabase/**`, `infrastructure/db/**`, `models/**`, `types/database.ts`, `scripts/db/**` |
| Game engine: seeded RNG, characterization tests (fixed contract, statistical checks, draw-order pins), pin regeneration | `.claude/rules/game-engine.md` | `src/functions/**`, `store/**`, `src/components/RegularSeason/**`, `src/components/Tournament/**`, `tests/factories/league*`, `tests/game/**` |
| E2E: Playwright suite, fake backend, store snapshot, tags/projects, phase timeouts, console allowlist, known layout issues, resize signatures | `.claude/rules/e2e.md` | `e2e/**`, `playwright.config.ts` |

## Conventions

- TypeScript with `strict: true`. No `any`, `as any` or `@ts-ignore`. In production code use `!` only where an invariant guarantees the value; prefer a small accessor that throws `GameDataError` (`src/functions/tournament/requireBracketData.ts`, `src/functions/teamStatsData/requireTeamStats.ts`). Tests may use `!` on values they just produced.
- Round identifiers are the union `1 | 2 | "sweet sixteen" | "elite eight" | "final four" | "finals" | "champion"` (`types/tournament`). Regions: `west | east | south | midwest`, plus `eastWest | southMidwest | championship` for later rounds.
- Barrel `index.ts` files everywhere - export new modules from them and import from the barrel.
- UI: Tailwind + shadcn/ui primitives in `src/components/UI/shadComponents/`, framer-motion for animation, `sonner` toasts, react-hook-form + zod schemas in `src/formSchemas/`.
- Commits: conventional prefixes (`feat:`, `fix:`, `refactor:`). Branch off `main` and open a PR; `main` auto-deploys.
- Preserve current gameplay behavior. The game engine is under characterization tests; how they work and when pins may change is in `.claude/rules/game-engine.md`.

## Workflow

- **Spec -> plan -> build with the superpowers skills.** For any new feature, behavior change or multi-step refactor, start with `superpowers:brainstorming` to agree a written spec, then `superpowers:writing-plans` for a step-by-step plan, then execute it (`superpowers:subagent-driven-development` or `superpowers:executing-plans`). Specs and plans are committed under `docs/superpowers/` (the skills' default location). Skip this only for trivial fixes, typos and docs-only changes.
- **Test-driven development.** Follow `superpowers:test-driven-development`: write a failing test, watch it fail for the right reason, write the minimal code to pass, then refactor. This applies to app code (vitest), database changes (pgTAP: write the failing policy/RPC test before the migration) and bug fixes (reproduce with a test first). For refactors of untested code, add characterization tests first (see `docs/DIAGNOSIS.md` step 6).
- Debug with `superpowers:systematic-debugging`; run `superpowers:verification-before-completion` (tests, lint, `tsc`) before claiming work is done or opening a PR.

## Legacy / ignore

- `src/mockData/` - fixtures used in dev mode.
