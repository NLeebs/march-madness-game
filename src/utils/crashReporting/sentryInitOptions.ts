import type { BrowserOptions } from "@sentry/nextjs";

/**
 * Where the browser sends crash reports, on our own domain so ad blockers don't drop them.
 * Vercel builds rewrite it to app/sentry-tunnel/route.ts; proxy.ts leaves it out of its matcher.
 */
export const SENTRY_TUNNEL_PATH = "/monitoring";

type SentryInitOptions = Pick<BrowserOptions, "dsn" | "environment" | "dataCollection">;

/**
 * Sentry.init options shared by the browser, Node and edge runtimes, or undefined
 * when there is no DSN (dev, CI, e2e), which leaves Sentry off. Errors only: no
 * tracing (tracesSampleRate unset) and no personal or request data.
 */
export function sentryInitOptions(
  dsn: string | undefined,
  environment: string | undefined
): SentryInitOptions | undefined {
  if (!dsn) return undefined;
  return {
    dsn,
    environment,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
  };
}
