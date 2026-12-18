import * as Sentry from "@sentry/nextjs";
import { SENTRY_TUNNEL_PATH, sentryInitOptions } from "@/src/utils/crashReporting/sentryInitOptions";

// Off unless NEXT_PUBLIC_SENTRY_DSN is set (only in Vercel), so dev, CI and e2e send nothing.
const options = sentryInitOptions(
  process.env.NEXT_PUBLIC_SENTRY_DSN,
  process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV
);
if (options) Sentry.init({ ...options, tunnel: { path: SENTRY_TUNNEL_PATH } });

// Next calls this on client-side navigations. Sentry only uses it for performance tracing, which we
// leave off; exporting it keeps the SDK's build check satisfied.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
