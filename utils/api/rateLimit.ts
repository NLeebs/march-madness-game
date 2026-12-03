import { createHmac } from "crypto";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import * as Sentry from "@sentry/nextjs";
import {
  RateLimitRepository,
  type RateLimitResult,
} from "@/infrastructure/db/RateLimitRepository";
import { resolveGameSigningSecret } from "@/utils/api/fieldToken";
import { RateLimitError, type RateLimitWindow } from "@/utils/errorHandling";

// Server-only. Limits are per IP in Postgres (check_rate_limits).

export type RateLimitedRoute = "season" | "tournament";

type RateLimitRule = {
  window: RateLimitWindow;
  windowSeconds: number;
  limit: number;
};

// Saved brackets, all players together: checked per request, counted by
// countSavedBracket only after a bracket is saved.
const GLOBAL_RULE: RateLimitRule = { window: "global", windowSeconds: 86400, limit: 500 };

// The per-IP daily tournament limit is a fifth of the site-wide cap, so one
// network (IPv4 address or IPv6 /48) can't use up the day on its own.
export const RATE_LIMITS: Record<RateLimitedRoute, RateLimitRule[]> = {
  season: [
    { window: "minute", windowSeconds: 60, limit: 20 },
    { window: "day", windowSeconds: 86400, limit: 500 },
  ],
  tournament: [
    { window: "minute", windowSeconds: 60, limit: 10 },
    { window: "day", windowSeconds: 86400, limit: 100 },
    GLOBAL_RULE,
  ],
};

// Per-instance, in-memory, before body validation and the database: a cheap
// cap on requests that never reach the Postgres limiter (bad JSON, forged
// tokens). Well above the Postgres minute limits, so real players never hit it.
const BURST_LIMIT = 60;
const BURST_WINDOW_MS = 60 * 1000;
const BURST_MAX_ENTRIES = 10_000;
const burstHits = new Map<string, { windowStart: number; count: number }>();

export function resetBurstLimitForTests(): void {
  burstHits.clear();
}

const REPORT_INTERVAL_MS = 5 * 60 * 1000;
const lastReportedMs = new Map<string, number>();

export function resetRateLimitReportsForTests(): void {
  lastReportedMs.clear();
}

/** At most one Sentry report per kind every 5 minutes. Never throws. */
function reportThrottled(
  kind: "limiter-failed" | "global-cap",
  error: unknown,
): void {
  const now = Date.now();
  const last = lastReportedMs.get(kind);
  if (last !== undefined && now - last < REPORT_INTERVAL_MS) return;
  lastReportedMs.set(kind, now);
  try {
    Sentry.captureException(error, { tags: { source: "rate-limit", kind } });
  } catch {
    // Reporting must never break the request.
  }
}

// In Next 14's Node runtime req.ip is undefined, so the first x-forwarded-for
// entry is used. That is trusted only because Vercel overwrites the header; on
// another host or proxy it is client-controlled. Requests with neither share
// one "unknown" bucket.
export function clientIp(req: NextRequest): string {
  if (req.ip) return req.ip;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

/** Expands an IPv6 address to its eight hextets, or null when it is malformed. */
function expandIpv6(ip: string): string[] | null {
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const parts = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (parts.length !== 8) return null;
  const hextets = parts.map((part) => part.toLowerCase().replace(/^0+(?=.)/, ""));
  return hextets.every((h) => /^[0-9a-f]{1,4}$/.test(h)) ? hextets : null;
}

/**
 * IPv4 as is, IPv4-mapped IPv6 as IPv4, other IPv6 as its /64 (or /48 when
 * asked: an ISP gives one subscriber a /56 or /48); the rest unchanged.
 */
export function normaliseIp(ip: string, ipv6Prefix: 64 | 48 = 64): string {
  const bare = ip.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  if (family === 4) return bare;
  if (family !== 6) return ip;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare);
  if (mapped?.[1] && isIP(mapped[1]) === 4) return mapped[1];
  const hextets = expandIpv6(bare);
  if (!hextets) return ip;
  return `${hextets.slice(0, ipv6Prefix / 16).join(":")}::/${ipv6Prefix}`;
}

export function rateLimitKey(
  route: RateLimitedRoute,
  window: RateLimitWindow,
  ip: string,
): string {
  if (window === "global") return `${route}:global:day`;
  // Daily windows group IPv6 by /48, so rotating through a subscriber's /64s
  // doesn't multiply the daily allowance; the minute window stays per /64.
  const hmac = createHmac("sha256", resolveGameSigningSecret())
    .update(normaliseIp(ip, window === "day" ? 48 : 64))
    .digest("hex")
    .slice(0, 32);
  return `${route}:${window}:${hmac}`;
}

/**
 * Counts one request against the route's limits. Throws RateLimitError (429)
 * when one is exceeded; if the limiter itself fails, the request is let through.
 */
export async function enforceRateLimit(
  req: NextRequest,
  route: RateLimitedRoute,
): Promise<void> {
  let checks: { rule: RateLimitRule; key: string }[];
  let result: RateLimitResult;
  try {
    const ip = clientIp(req);
    checks = RATE_LIMITS[route].map((rule) => ({
      rule,
      key: rateLimitKey(route, rule.window, ip),
    }));
    result = await new RateLimitRepository().check(
      checks.map(({ rule, key }) => ({
        key,
        windowSeconds: rule.windowSeconds,
        limit: rule.limit,
        increment: rule.window !== "global",
      })),
    );
  } catch (error) {
    reportThrottled("limiter-failed", error);
    return;
  }

  if (result.deniedKey === null) return;
  const denied = checks.find(({ key }) => key === result.deniedKey);
  if (!denied) return;

  const error = new RateLimitError(
    result.retryAfterSeconds ?? denied.rule.windowSeconds,
    denied.rule.window,
  );
  if (denied.rule.window === "global") reportThrottled("global-cap", error);
  throw error;
}

/**
 * Counts one saved bracket against the site-wide daily cap. Call it only after
 * a bracket is saved (not on previews, which never save). Never throws.
 */
export async function countSavedBracket(): Promise<void> {
  try {
    await new RateLimitRepository().check([
      {
        key: rateLimitKey("tournament", "global", ""),
        windowSeconds: GLOBAL_RULE.windowSeconds,
        limit: GLOBAL_RULE.limit,
        increment: true,
      },
    ]);
  } catch (error) {
    reportThrottled("limiter-failed", error);
  }
}

/**
 * Cheap per-instance limit, run before the body is read. Throws a minute
 * RateLimitError (429) past BURST_LIMIT requests a minute per IP and route.
 */
export function enforceBurstLimit(req: NextRequest, route: RateLimitedRoute): void {
  const now = Date.now();
  const windowStart = Math.floor(now / BURST_WINDOW_MS) * BURST_WINDOW_MS;
  if (burstHits.size >= BURST_MAX_ENTRIES) {
    burstHits.forEach((entry, key) => {
      if (entry.windowStart < windowStart) burstHits.delete(key);
    });
    // Still full within one minute: start over rather than grow without bound.
    if (burstHits.size >= BURST_MAX_ENTRIES) burstHits.clear();
  }
  const key = `${route}:${normaliseIp(clientIp(req))}`;
  const entry = burstHits.get(key);
  const count = entry && entry.windowStart === windowStart ? entry.count + 1 : 1;
  burstHits.set(key, { windowStart, count });
  if (count > BURST_LIMIT) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + BURST_WINDOW_MS - now) / 1000));
    throw new RateLimitError(retryAfterSeconds, "minute");
  }
}
