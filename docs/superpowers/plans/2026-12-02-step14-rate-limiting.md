# Step 14 - Real Rate Limiting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the per-instance in-memory rate limiter with a Postgres-backed one (per-IP minute and day windows plus a site-wide daily bracket cap) that answers 429 and is handled gracefully in the browser.

**Architecture:** A `rate_limits` table and a `check_rate_limits` function (service_role only) count fixed windows atomically. `RateLimitRepository` (second service-role repository) calls it; `enforceRateLimit(req, route)` in `utils/api/rateLimit.ts` derives the hashed client key, checks the route's windows in order, throws `RateLimitError` (429) and fails open on DB errors. The browser recognises `RateLimitError` from `apiError`, keeps it away from the error boundary, and shows a toast.

**Tech Stack:** Next.js 14 route handlers, Supabase Postgres + pg_cron + pgTAP, TanStack Query mutations, sonner, vitest, `@sentry/nextjs`.

**Spec:** `docs/superpowers/specs/2026-12-02-step14-rate-limiting-design.md`

## Global Constraints

- Limits (exact): season 20/minute and 500/day per IP; tournament 10/minute and 200/day per IP, then a site-wide 500/day. Windows are fixed and epoch-aligned (the day resets at 00:00 UTC).
- Over limit: HTTP 429, code `RATE_LIMIT_EXCEEDED`, header `Retry-After: <seconds>`, body `error.details = { retryAfterSeconds, window }` with `window` one of `"minute" | "day" | "global"`.
- Toast copy: minute -> "Too many games from your network. Try again in a minute."; day -> "Too many games from your network today. Try again tomorrow."; global -> "The game is very busy today. Try again tomorrow."
- No raw IP is stored: key = HMAC-SHA256 of the normalised IP with `GAME_SIGNING_SECRET`, hex, first 32 chars. IPv6 counted per /64; IPv4-mapped IPv6 counts as the IPv4.
- Fail open on any limiter error; report to Sentry tagged `source: "rate-limit"`, at most once per server instance per 5 minutes per kind (`"limiter-failed"`, `"global-cap"`).
- A 429 never reaches `GameErrorBoundary` / `reportCrash`.
- `check_rate_limits` executable by `service_role` only; `rate_limits` has RLS on, no policies, nothing granted to `anon`/`authenticated`.
- Conventions: strict TS, no `any`; barrels; conventional commits; TDD (watch each test fail first). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Migration must be safe for the currently deployed app (it only adds objects). Regenerate `types/database.ts` with `npm run db:types` after it.

## Review Focus

1. **Season 429 arriving before the 1-second Start transition finishes** - the delayed `activateRegularSeason` in `StartButton` must not fire afterwards, and Start must be clickable again. Test in Task 6.
2. **`x-forwarded-for` with several entries / spaces / IPv6 with zone or brackets** - the first entry, trimmed, normalised; garbage falls back to the raw string (still hashed). Tests in Task 4.
3. **Limiter function missing during the deploy race (PGRST202) or DB down** - request succeeds, one Sentry report per 5 minutes, not one per request. Tests in Task 4.
4. **A request denied by the per-IP minute window must not count toward the day or global windows.** pgTAP test in Task 1.
5. **Non-429 failures keep crashing as before** (e.g. 500 from the tournament route still reaches the boundary). Tests in Tasks 5 and 6.

---

### Task 1: `rate_limits` table, `check_rate_limits` function, prune job

**Files:**
- Create: `supabase/migrations/20261202120000_rate_limits.sql`
- Create: `supabase/tests/database/25_rate_limits.test.sql`
- Modify: `supabase/tests/database/19_stats_cron_and_privileges.test.sql` (the cron `results_eq` list gains the prune job; rename the assertion to "cron jobs")
- Modify: `supabase/cron/jobs.md` (add the job; say it is created by the new migration)
- Modify: `types/database.ts` (regenerated)
- Modify: `.claude/rules/database.md` (new table/function/job; tables list; service role used by `BracketPersistenceRepository` and `RateLimitRepository`)

**Interfaces:**
- Produces: `public.check_rate_limits(p_keys text[], p_window_seconds integer[], p_limits integer[]) returns table(denied_key text, retry_after_seconds integer)` - exactly one row. Checks the windows in array order; for each, upserts `(key, window_start)` and increments `count`; the first one whose new count exceeds its limit stops the loop and is returned as `denied_key` with `retry_after_seconds = greatest(1, ceil(extract(epoch from window_start + window - now())))`. Later windows are not touched. All allowed -> `(null, null)`. Raises if the three arrays differ in length or are empty.
- Window start: `to_timestamp(floor(extract(epoch from now()) / p_window_seconds[i]) * p_window_seconds[i])`.
- Table `public.rate_limits(key text, window_start timestamptz, count integer not null, primary key (key, window_start))`.
- Cron job name `Prune Rate Limits`, schedule `17 * * * *`, command `delete from public.rate_limits where window_start < now() - interval '2 days'`.

- [ ] **Step 1: Write the failing pgTAP test `25_rate_limits.test.sql`**

Assertions (run as `service_role` via `set local role service_role` unless stated):
- `has_table('public','rate_limits')`, RLS enabled (`select relrowsecurity from pg_class ...` is true), no policies on it.
- `anon` and `authenticated`: `has_function_privilege(..., 'check_rate_limits(text[],integer[],integer[])', 'execute')` false; `has_table_privilege` false for select/insert/update/delete. `service_role` execute true.
- Counting: three calls with `array['t:a'], array[60], array[2]` -> rows `(null,null)`, `(null,null)`, then `denied_key = 't:a'` and `retry_after_seconds` between 1 and 60.
- Separate keys don't interfere: `t:b` after `t:a` is denied still returns `(null,null)`.
- Order/short-circuit: with `array['t:m','t:d'], array[60,86400], array[1,100]`, call twice; second returns `denied_key = 't:m'`, and `select count from rate_limits where key='t:d'` is 1 (not 2).
- New window resets: insert `('t:old', <current 60s window_start> - interval '60 seconds', 99)`, call with limit 1 -> allowed.
- Mismatched arrays raise (`throws_ok`).
- Cron: `select schedule, command from cron.job where jobname = 'Prune Rate Limits'` equals the values above.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx supabase db start` then `npx supabase test db`
Expected: `25_rate_limits` fails (table/function missing); 19 still passes.

- [ ] **Step 3: Write the migration**

Header comment: step 14, finding 4; safe with deployed code (adds objects only). Create the table, `alter table ... enable row level security`, `revoke all on public.rate_limits from anon, authenticated`, the plpgsql function (`security invoker`, `set search_path = ''`, fully qualified names), `revoke execute ... from public, anon, authenticated`, `grant execute ... to service_role`, and `select cron.schedule('Prune Rate Limits', '17 * * * *', $$delete from public.rate_limits where window_start < now() - interval '2 days'$$);`. Update test 19's list and `jobs.md`.

- [ ] **Step 4: Run the DB tests to verify they pass**

Run: `npx supabase db reset` then `npx supabase test db`
Expected: all files pass, including 19 and 25.

- [ ] **Step 5: Regenerate types and check**

Run: `npm run db:types` then `npm run db:types:check` and `npx tsc --noEmit`
Expected: `types/database.ts` gains `rate_limits` and `check_rate_limits`; check and tsc pass.

- [ ] **Step 6: Update `.claude/rules/database.md`, commit**

```bash
git add supabase types/database.ts .claude/rules/database.md
git commit -m "feat(db): rate_limits table and check_rate_limits function"
```

---

### Task 2: `RateLimitError`, 429 responses and client parsing

**Files:**
- Modify: `utils/errorHandling/AppError.ts`
- Modify: `utils/errorHandling/errorHandler.ts`
- Modify: `src/utils/apiErrorReason.ts`
- Test: `tests/unit/errorHandling/rateLimitError.test.ts` (create; or the existing errorHandler test file if one exists - check `tests/unit` first)
- Test: `tests/unit/utils/apiErrorReason.test.ts` (extend if it exists, else create)

**Interfaces:**
- Produces (from `@/utils/errorHandling`):
  - `type RateLimitWindow = "minute" | "day" | "global"`
  - `class RateLimitError extends AppError` - `constructor(retryAfterSeconds: number, window: RateLimitWindow, message = "Too many requests, please try again later")`; status 429, code `"RATE_LIMIT_EXCEEDED"`, `name = "RateLimitError"`, readonly `retryAfterSeconds`, `window`.
  - `isRateLimitError(error: unknown): error is RateLimitError`
- `handleApiError(new RateLimitError(30, "minute"))` -> status 429, header `Retry-After: 30`, body `error.code = "RATE_LIMIT_EXCEEDED"`, `error.details = { retryAfterSeconds: 30, window: "minute" }`.
- `apiError(response, action)` returns a `RateLimitError` (same `retryAfterSeconds`, `window`, message prefixed as today: `Failed to <action> (429 RATE_LIMIT_EXCEEDED): ...`) when status is 429, code is `RATE_LIMIT_EXCEEDED` and `details` is an object with a valid window and a positive number; otherwise unchanged behaviour (a 429 without valid details stays a plain `AppError`).

- [ ] **Step 1: Write failing tests**

- `handleApiError` with a `RateLimitError(30, "minute")`: status 429, `response.headers.get("Retry-After") === "30"`, body details as above.
- `handleApiError` with a `ValidationError` has no `Retry-After` header.
- `apiError` on `new Response(JSON.stringify({ success:false, error:{ message:"Too many requests, please try again later", code:"RATE_LIMIT_EXCEEDED", statusCode:429, details:{ retryAfterSeconds:3600, window:"day" } } }), { status: 429 })` -> `isRateLimitError(e)`, `e.window === "day"`, `e.retryAfterSeconds === 3600`, `e.statusCode === 429`.
- `apiError` on a 429 with HTML body -> not a `RateLimitError`, `statusCode` 429.
- `apiError` on a 400 validation body with field details -> message unchanged from today (existing tests keep passing).

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/unit/errorHandling tests/unit/utils/apiErrorReason.test.ts`
Expected: FAIL, `RateLimitError` not exported.

- [ ] **Step 3: Implement** the class and guard in `AppError.ts`; in `handleApiError` set `details` and, after building the response, `response.headers.set("Retry-After", String(error.retryAfterSeconds))`; in `apiErrorReason.ts` read the details object when it is not an array (keep the field-detail array path as is).

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/unit` - Expected: PASS.

- [ ] **Step 5: Commit** `feat: RateLimitError answers 429 with Retry-After`

---

### Task 3: `RateLimitRepository`

**Files:**
- Create: `infrastructure/db/RateLimitRepository.ts` (export from `infrastructure/db/index.ts` if a barrel exists)
- Test: `tests/unit/infrastructure/rateLimitRepository.test.ts`
- Modify: `tests/unit/infrastructure/repositoryClients.test.ts` (add "RateLimitRepository uses service role", mirroring the BracketPersistence case; keep it out of the read-repository loop)

**Interfaces:**
- Consumes: `check_rate_limits` (Task 1).
- Produces: `type RateLimitCheck = { key: string; windowSeconds: number; limit: number }`; `class RateLimitRepository { check(checks: RateLimitCheck[]): Promise<{ deniedKey: string | null; retryAfterSeconds: number | null }> }`. Service-role client built in the constructor.

- [ ] **Step 1: Failing tests** (mock `createSupabaseServiceRoleClient` like `bracketPersistenceRepository.test.ts`):
  - calls `rpc("check_rate_limits", { p_keys: ["a","b"], p_window_seconds: [60, 86400], p_limits: [10, 200] })` for two checks and maps `data: [{ denied_key: "a", retry_after_seconds: 12 }]` to `{ deniedKey: "a", retryAfterSeconds: 12 }`.
  - `data: [{ denied_key: null, retry_after_seconds: null }]` -> both null.
  - `error: { message: "boom" }` -> rejects `"Failed to check rate limit: boom"`.
  - empty `data` -> rejects `"Failed to check rate limit: no result"`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/infrastructure` - Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the class (class doc: second service-role repository; `check_rate_limits` is service_role only so anon can't spend another IP's budget).
- [ ] **Step 4: Run** same command - Expected: PASS.
- [ ] **Step 5: Commit** `feat: RateLimitRepository`

---

### Task 4: `enforceRateLimit` and route wiring

**Files:**
- Create: `utils/api/rateLimit.ts`
- Modify: `utils/api/fieldToken.ts` (export `resolveSecret` as `resolveGameSigningSecret`; update its uses in the file)
- Modify: `app/api/season/route.ts`, `app/api/bracket/simulation/route.ts`
- Modify: `utils/errorHandling/middleware.ts` (delete `rateLimit` and `rateLimitMap`), `utils/errorHandling/apiSecurity.ts` (delete the `rateLimit` option of `createSecurityMiddleware`)
- Test: `tests/unit/utils/rateLimit.test.ts` (create)
- Modify: `tests/integration/bracketSimulation.test.ts`, `tests/integration/season.test.ts`

**Interfaces:**
- Consumes: `RateLimitRepository`, `RateLimitError` (Tasks 2-3).
- Produces:
  - `type RateLimitedRoute = "season" | "tournament"`
  - `RATE_LIMITS: Record<RateLimitedRoute, { window: RateLimitWindow; windowSeconds: number; limit: number; perIp: boolean }[]>` with the Global Constraints values, in order minute, day, (tournament) global.
  - `clientIp(req: NextRequest): string` - `req.ip`, else first `x-forwarded-for` entry trimmed, else `"unknown"`.
  - `normaliseIp(ip: string): string` - IPv4 unchanged; `::ffff:a.b.c.d` -> `a.b.c.d`; IPv6 -> first four hextets of the expanded form joined with `:` plus `::/64` (e.g. `2001:db8:0:1::/64`); anything unparsable returned unchanged (strip `[...]` and `%zone` first).
  - `rateLimitKey(route, window, ip): string` - `` `${route}:${window}:${hmac}` `` for per-IP windows, `` `${route}:global:day` `` for the global one; hmac = HMAC-SHA256(`normaliseIp(ip)`, `resolveGameSigningSecret()`) hex, first 32 chars.
  - `enforceRateLimit(req: NextRequest, route: RateLimitedRoute): Promise<void>` - one `repository.check(...)`; `deniedKey` maps back to its window -> throws `new RateLimitError(retryAfterSeconds, window)`; on `"global"` also `reportThrottled("global-cap", ...)` before throwing. Repository throws -> `reportThrottled("limiter-failed", error)` and return.
  - `reportThrottled(kind, error)` (module-private) with a module-level `Map<kind, lastReportedMs>`, 5-minute interval, `Sentry.captureException(error, { tags: { source: "rate-limit", kind } })` inside try/catch. Export `resetRateLimitReportsForTests()` for tests.
- Routes: call `await enforceRateLimit(req, "season" | "tournament")` right after `validateRequest(...)` (so malformed bodies are rejected without spending budget). Replace the old comments with one line: limits are per IP in Postgres (`utils/api/rateLimit.ts`).

- [ ] **Step 1: Failing unit tests** in `rateLimit.test.ts` (mock `@/infrastructure/db/RateLimitRepository` and `@sentry/nextjs`; stub `GAME_SIGNING_SECRET` to a 32+ char value):
  - `clientIp`: `x-forwarded-for: "203.0.113.5, 10.0.0.1"` -> `"203.0.113.5"`; no header -> `"unknown"`.
  - `normaliseIp`: `"203.0.113.5"` same; `"::ffff:203.0.113.5"` -> `"203.0.113.5"`; `"2001:db8:0:1:aaaa::1"` and `"2001:0db8:0000:0001:ffff:ffff:ffff:ffff"` both -> `"2001:db8:0:1::/64"`; `"[2001:db8::1]"` and `"fe80::1%eth0"` parse; `"not-an-ip"` unchanged.
  - `rateLimitKey`: same /64 -> same key; different IPv4 -> different keys; key never contains the IP; global key is `"tournament:global:day"`.
  - `enforceRateLimit(req, "tournament")` sends checks `[minute 60 10, day 86400 200, global 86400 500]` in that order; season sends `[minute 60 20, day 86400 500]`.
  - denied minute -> rejects with `RateLimitError` `window "minute"`, `retryAfterSeconds` from the repo; denied global -> `window "global"` and one Sentry call with `tags.kind = "global-cap"`.
  - repository throws -> resolves; two failures within 5 minutes -> one Sentry call (`vi.useFakeTimers`/`vi.setSystemTime`); after 5 minutes -> second call.
- [ ] **Step 2: Run** `npx vitest run tests/unit/utils/rateLimit.test.ts` - Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `utils/api/rateLimit.ts` and the `fieldToken.ts` export. Use `node:net` `isIP` for detection and a small expander for `::`.
- [ ] **Step 4: Run** same - Expected: PASS.
- [ ] **Step 5: Failing integration tests** - in both route tests mock `@/utils/api/rateLimit` (`enforceRateLimit: vi.fn()` resolving by default). Replace the "allows 60 requests" test in `bracketSimulation.test.ts` with:
  - `enforceRateLimit` rejects `new RateLimitError(42, "minute")` -> status 429, `Retry-After: 42`, `error.details = { retryAfterSeconds: 42, window: "minute" }`, `playTournament` not called.
  - called with `"tournament"`; not called when the body fails validation (400).
  - Same three for season (`"season"`, `playSeason` not called).
- [ ] **Step 6: Run** `npx vitest run tests/integration/bracketSimulation.test.ts tests/integration/season.test.ts` - Expected: FAIL (routes still use the old limiter).
- [ ] **Step 7: Wire the routes; delete the old limiter and option.** `grep -rn "rateLimit(" app utils` returns only `utils/api/rateLimit.ts` uses.
- [ ] **Step 8: Run** `npx vitest run` and `npx tsc --noEmit` and `npm run lint` - Expected: all pass.
- [ ] **Step 9: Commit** `feat: Postgres rate limit on the season and tournament routes`

---

### Task 5: Tournament 429 -> toast, picks unlock

**Files:**
- Create: `src/utils/rateLimitMessage.ts` (export from `src/utils/index.ts`)
- Modify: `src/hooks/usePlayTournament.ts`
- Modify: `src/components/UI/PlayTournamentButton.tsx`
- Test: `tests/unit/utils/rateLimitMessage.test.ts`, `src/components/UI/__tests__/PlayTournamentButton.test.tsx`

**Interfaces:**
- Consumes: `RateLimitError`, `isRateLimitError` (Task 2).
- Produces: `rateLimitMessage(error: RateLimitError): string` - the three Global Constraints strings by `window`.
- `usePlayTournament`: `throwOnError: (error) => !isRateLimitError(error)`.
- `PlayTournamentButton`: `mutate(..., { onSuccess, onError })`; `onError` for a rate-limit error -> `toast(rateLimitMessage(error))` (sonner) and `submittedRef.current = false`; other errors untouched (the hook throws them).

- [ ] **Step 1: Failing tests**
  - `rateLimitMessage` returns each exact string.
  - Button test (follow the file's existing render/mocking setup): `playTournamentPost` rejects a `RateLimitError(30, "minute")` -> toast called with the minute string, no error boundary fallback rendered, button enabled again, a second click calls `playTournamentPost` again.
  - `playTournamentPost` rejects `new AppError("Failed", 500)` -> boundary fallback rendered (as today), no toast.
- [ ] **Step 2: Run** `npx vitest run src/components/UI/__tests__/PlayTournamentButton.test.tsx tests/unit/utils/rateLimitMessage.test.ts` - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same - Expected: PASS.
- [ ] **Step 5: Commit** `feat: tournament rate limit shows a toast and unlocks picks`

---

### Task 6: Season 429 -> back to the start screen

**Files:**
- Modify: `src/hooks/usePlaySeason.ts` (`throwOnError` skips rate limits; `useRethrowPlaySeasonError` ignores them; add `useRecoverFromSeasonRateLimit`; export from `src/hooks/index.ts`)
- Modify: `src/components/App.tsx` (call `useRecoverFromSeasonRateLimit()` next to `useRethrowPlaySeasonError()`)
- Modify: `src/components/UI/StartButton.tsx`
- Test: `src/components/UI/__tests__/StartButton.test.tsx`, `tests/unit/hooks/usePlaySeason.test.ts(x)` (extend existing hook tests if present)

**Interfaces:**
- Consumes: `isRateLimitError`, `rateLimitMessage` (Tasks 2, 5).
- Produces: `useRecoverFromSeasonRateLimit(): void` - reads the latest `PLAY_SEASON_KEY` mutation (`useMutationState`, select `{ error, submittedAt }`); when the latest error is a rate limit and its `submittedAt` hasn't been handled (ref), it toasts `rateLimitMessage(error)` once and dispatches `appStateActions.activateStartScreen()` then `appStateActions.loadingComplete()` (activateStartScreen clears every flag; team stats are already loaded).
- `StartButton`: pass `mutate({ yearId }, { onError })`; on a rate-limit error set a `rateLimitedRef` and reset `startedRef.current = false`. After the transition delay, if `rateLimitedRef.current` skip `setYearId` / scoring rules / `activateRegularSeason` (and clear the ref). Reset `rateLimitedRef` at the start of each click.

- [ ] **Step 1: Failing tests**
  - Early 429 (resolve the rejection before the transition timer fires, fake timers): after the delay `appState.startScreen` is true, `regularSeason` false, one toast, Start clickable and a second click calls `playSeasonPost` again.
  - Late 429 (rejection after `activateRegularSeason`; render `App` or the hook with the store): state returns to `startScreen: true`, `regularSeason: false`, `transition: false`; one toast; no crash screen.
  - `useRethrowPlaySeasonError` does not throw for a rate-limit error; still throws for `new AppError("x", 500)`.
- [ ] **Step 2: Run** `npx vitest run src/components/UI/__tests__/StartButton.test.tsx tests/unit/hooks` - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run` - Expected: PASS.
- [ ] **Step 5: Commit** `feat: season rate limit returns to the start screen with a toast`

---

### Task 7: Docs and full verification

**Files:**
- Modify: `docs/DIAGNOSIS.md` - finding 4: "**Fixed in step 14:** ..." (Postgres counters, limits, 429, site-wide cap); roadmap table gains row 14 (done, spec path); remove "Real rate limiting" from the Later row.
- Modify: `CLAUDE.md` - "Persisting a bracket": "rate-limited" -> "rate-limited per IP plus a site-wide daily cap in Postgres (`utils/api/rateLimit.ts`, 429 -> toast)"; "Adding an API endpoint" step 1: service role is used by `BracketPersistenceRepository` and `RateLimitRepository`.
- Modify: `README-API-Error-Handling.md` only if it documents `rateLimit()` (remove that section).

- [ ] **Step 1: Edit the docs.**
- [ ] **Step 2: Verify everything**

Run: `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npx next build`, `npx supabase test db`, `npm run db:types:check`, and `npm run e2e` (in the background; ~4-14 min).
Expected: all green. e2e intercepts `/api/season` and `/api/bracket/simulation` in the browser, so it never reaches the limiter.

- [ ] **Step 3: Commit** `docs: step 14 rate limiting`
