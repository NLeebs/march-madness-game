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
  perIp: boolean;
};

export const RATE_LIMITS: Record<RateLimitedRoute, RateLimitRule[]> = {
  season: [
    { window: "minute", windowSeconds: 60, limit: 20, perIp: true },
    { window: "day", windowSeconds: 86400, limit: 500, perIp: true },
  ],
  tournament: [
    { window: "minute", windowSeconds: 60, limit: 10, perIp: true },
    { window: "day", windowSeconds: 86400, limit: 200, perIp: true },
    { window: "global", windowSeconds: 86400, limit: 500, perIp: false },
  ],
};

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

/** IPv4 as is, IPv4-mapped IPv6 as IPv4, other IPv6 as its /64; the rest unchanged. */
export function normaliseIp(ip: string): string {
  const bare = ip.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  if (family === 4) return bare;
  if (family !== 6) return ip;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare);
  if (mapped?.[1] && isIP(mapped[1]) === 4) return mapped[1];
  const hextets = expandIpv6(bare);
  if (!hextets) return ip;
  return `${hextets.slice(0, 4).join(":")}::/64`;
}

export function rateLimitKey(
  route: RateLimitedRoute,
  window: RateLimitWindow,
  ip: string,
): string {
  if (window === "global") return `${route}:global:day`;
  const hmac = createHmac("sha256", resolveGameSigningSecret())
    .update(normaliseIp(ip))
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
