import * as Sentry from "@sentry/nextjs";
import { SENTRY_TUNNEL_PATH, sentryInitOptions } from "@/src/utils/crashReporting/sentryInitOptions";

// Off unless NEXT_PUBLIC_SENTRY_DSN is set (only in Vercel), so dev, CI and e2e send nothing.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" && process.env.NEXT_RUNTIME !== "edge") return;
  const options = sentryInitOptions(
    process.env.NEXT_PUBLIC_SENTRY_DSN,
    process.env.VERCEL_ENV ?? process.env.NODE_ENV
  );
  if (!options) return;
  // Lets the Node server accept browser reports at the tunnel path, for our own DSN only. On Vercel the
  // build's rewrite sends them to app/sentry-tunnel/route.ts instead. The edge SDK has no tunnel.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    Sentry.init({ ...options, integrations: [Sentry.serveTunnelIntegration({ path: SENTRY_TUNNEL_PATH })] });
  } else {
    Sentry.init(options);
  }
}
