# Dependency upgrades PR 2: library majors - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the app's libraries to their current majors (and Node 24, which firebase 13 needs) with nothing the player sees changing.

**Architecture:** One task per library group, each ending green (vitest, tsc, lint) and committed, so a break points at one group. Code changes are limited to what each major removes; characterization tests go in before the zod change.

**Tech Stack:** npm, Node 24, Redux Toolkit 2 / react-redux 9, framer-motion 15, zod 4, @hookform/resolvers 7, firebase 13, @supabase/ssr 0.12, Vitest 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-dependency-upgrades-design.md` (PR 2)

## Global Constraints

- Branch `chore/deps-library-majors` off `main` (24360f2). One PR.
- No `--force`, no `--legacy-peer-deps`, no audit exceptions without a reason.
- `next`, `react`, `react-dom`, `eslint`, `eslint-config-next`, `typescript`, `tailwindcss` stay on their current major (PR 3).
- Node: user decision 2026-12-17, move to Node 24. firebase 13.x pins `@firebase/app` and `@firebase/firestore` to `node >=24.12.0`; jsdom 31 accepts `^24.15.0`. So `engines.node` = `"^24.15.0"` (not `>=`, so Vercel can't pick an untested major), every `node-version` in `.github/workflows/*.yml` = `24`, `@types/node` = `^24`.
- Target versions: `@reduxjs/toolkit ^2.16.0`, `react-redux ^9.3.1`, `framer-motion ^15.0.3`, `zod ^4.6.7`, `@hookform/resolvers ^7.0.22`, `firebase ^13.5.1`, `uuid ^14.0.3`, `dotenv ^18.0.10`, `lucide-react ^1.94.0` (1.0.0 was a bad publish), `@supabase/ssr ^0.12.7`.
- Engine pins (`tests/game/**`) must not change. Form error messages must not change.
- Vitest file count stays 160 plus the new test files (no file silently dropped).

## Review Focus

- **Team stats from Firebase on the real runtime.** Unit tests mock Firestore, so firebase 13 is only proven by a real read: after the PR's Vercel preview deploys, start a game there (the season comes from `POST /api/season`, which reads Firebase). Previews don't save brackets. Also check the preview's build log says Node 24.
- **UUID acceptance.** zod 4's `.uuid()` rejects ids that aren't RFC 9562 variants, like the `11111111-…` fixtures. `z.guid()` keeps zod 3's behavior. Pinned by tests in Task 2.
- **Form messages.** zod 4 changes default messages. Every form field here has a custom message; pinned by tests in Task 2 before the upgrade.
- **framer-motion 15 exit animations.** `AnimatePresence` now makes exiting elements `inert`, and `opacity: 0` on mount renders as 0.001. Clicks during phase transitions (e2e) and `toBeVisible` checks are where this shows. Full e2e run in Task 6.
- **Auth cookies after @supabase/ssr 0.12.** The cookie code was rewritten (chunked base64url). An existing logged-in session must survive: log in on the preview, or with `npm run dev` and an existing cookie; e2e `auth.spec.ts` covers the fake backend.

---

### Task 1: Node 24 and firebase 13

**Files:** `package.json`, `package-lock.json`, `.github/workflows/ci.yml`, `.github/workflows/deploy-migrations.yml`, `.claude/rules/e2e.md` (only if it names a Node version).

- [ ] Baseline: `npx vitest run` (160 files, 2019 tests), `npm audit` (15: 8 moderate, 6 high, 1 critical).
- [ ] Set `engines.node`, every `node-version`, `@types/node ^24`, `firebase ^13.5.1`; `npm install`.
- [ ] `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`: all pass. `npm audit`: no `firebase`, `@firebase/*` or `@grpc/grpc-js` entries.
- [ ] Commit `chore: move to Node 24 and firebase 13`.

### Task 2: zod 4 and @hookform/resolvers 7

**Files:**
- Create: `tests/unit/formSchemas/formSchemas.test.ts`
- Modify: `tests/unit/api/simulationSchema.test.ts` (or a new `tests/unit/api/seasonSchema.test.ts`)
- Modify: `models/teamData/ConferenceMap.ts`, `FirebaseSnapshot.ts`, `TeamMap.ts`, `models/user/UserStats.ts` (`z.record(z.string(), X)`), `utils/errorHandling/errorHandler.ts` (`.errors` -> `.issues`), every `.uuid()` in `app/api/**/schema.ts` and `utils/api/fieldToken.ts` -> `z.guid()`.

- [ ] Write characterization tests on zod 3 (they must pass before the upgrade):
  - `formSchemas`: for each form, the message for an empty/invalid value of each field equals today's text, e.g. `loginFormSchema` with `email: "x"` gives `"Invalid email format"`, `password: ""` gives `"Password is required... Obviously"`; `signupFormSchema` mismatched passwords gives `"Passwords don't match"` at path `["confirmPassword"]`; a valid sample of each form parses.
  - Request schemas: `SeasonRequestSchema.safeParse({ yearId: "11111111-1111-1111-1111-111111111111" }).success === true`; `{ yearId: "not-a-uuid" }` fails; the same all-1s id is accepted as `anonUserId` in `SimulationRequestSchema` and in a field-token payload round trip (`utils/api/fieldToken.ts`).
- [ ] Run them: pass on zod 3. Commit `test: pin form messages and id validation before zod 4`.
- [ ] Upgrade `zod ^4.6.7`, `@hookform/resolvers ^7.0.22`; make the changes listed under Files. Deprecated-but-supported forms (`.strict()`, `.email()`) stay; tsc is the guide for anything else.
- [ ] `npx vitest run`, `npx tsc --noEmit`, `npm run lint`: pass, including the new tests unchanged. `npm audit`: no `zod` entry.
- [ ] Commit `chore: upgrade zod to 4`.

### Task 3: Redux Toolkit 2 and react-redux 9

**Files:** `package.json`; test middleware typed with redux 5's `unknown` action (e.g. `src/components/RegularSeason/__tests__/PlayRegularSeasonGames.test.tsx`: narrow with `isAction()` or `slice.actions.x.match()`, `AnyAction` -> `UnknownAction`).

- [ ] Upgrade; fix only what tsc reports.
- [ ] `npx vitest run` (engine pins in `tests/game/**` unchanged), `npx tsc --noEmit`, `npm run lint`. Grep the vitest output for new `useSelector`/selector warnings; any that appear are fixed at the selector, not silenced.
- [ ] Commit `chore: upgrade Redux Toolkit 2 and react-redux 9`.

### Task 4: framer-motion 15, lucide-react 1, uuid 14, dotenv 18

**Files:** `package.json`; tests only if they break for the reasons in Review Focus (a test that queried an icon by role now finds it `aria-hidden`; fix the query, or the button's own `aria-label` if it relied on the icon).

- [ ] Upgrade; `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- [ ] Commit `chore: upgrade framer-motion, lucide-react, uuid and dotenv`.

### Task 5: @supabase/ssr 0.12 and its cache headers

**Files:**
- Create: `tests/unit/utils/refreshSupabaseSession.test.ts`
- Modify: `utils/supabase/refreshSupabaseSession.ts`

Since 0.10, `setAll(cookiesToSet, headers)` passes headers (`Cache-Control` etc.) that stop a CDN caching a response that carries someone's refreshed session. The middleware must put them on its response. `infrastructure/db/supabaseServer.ts` can't set response headers from `cookies()`; it stays as is (the middleware has already refreshed the session).

- [ ] Upgrade `@supabase/ssr ^0.12.7`.
- [ ] Failing test: mock `@supabase/ssr`'s `createServerClient` to call `setAll([{ name: "sb-x-auth-token", value: "v", options: { path: "/" } }], { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Expires: "0", Pragma: "no-cache" })` and return `{ auth: { getUser: async () => ({}) } }`; `refreshSupabaseSession(new NextRequest("http://localhost/"))` returns a response whose cookie `sb-x-auth-token` is `"v"` and whose headers include those three. A second case: no `setAll` call means no `Cache-Control` added.
- [ ] Run: fails on the headers. Implement: in `setAll(cookiesToSet, headers)`, after rebuilding `response`, set each header on `response.headers`. Run: passes.
- [ ] `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- [ ] Commit `fix: keep refreshed sessions out of shared caches`.

### Task 6: verify, record, PR

**Files:** spec status line + "As built" for PR 2, `docs/DIAGNOSIS.md` finding 19, `CLAUDE.md` (only if a command or version it states changed).

- [ ] `npm run e2e` (Node 24 locally): all pass except the 2 known skips. A changed layout signature is a finding, not a regeneration.
- [ ] `npm audit`: list what remains; each must be fixed only by PR 3 (next, postcss, the ESLint 8 chain).
- [ ] Update the docs, commit `docs: record dependency upgrades PR 2`, push, open the PR (body lists the Review Focus checks still to do on the preview).
- [ ] On the preview: the build log shows Node 24, a game starts (Firebase read), log in works.
