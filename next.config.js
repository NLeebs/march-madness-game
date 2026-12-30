const { withSentryConfig } = require("@sentry/nextjs/config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Always define the flag so an unset value is inlined as "" and the e2e-only
  // store exposure is compiled out of production builds.
  env: { NEXT_PUBLIC_E2E: process.env.NEXT_PUBLIC_E2E ?? "" },
  // A school without a logo file shows a basketball. A fallback applies only after the files in
  // public/ are checked, so it can never hide a real logo.
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [],
      fallback: [{ source: "/team-logos/:slug.png", destination: "/placeholder-team-logo.png" }],
    };
  },
};

// Browser reports go to /monitoring (tunnel set in instrumentation-client.ts). In Vercel builds
// withSentryConfig rewrites Sentry envelope requests to app/sentry-tunnel/route.ts.
// Source maps upload only when SENTRY_AUTH_TOKEN is set (Vercel build env); other builds skip it.
module.exports = withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  // The build plugin otherwise reports its own usage to Sentry on every build, including CI and e2e.
  telemetry: false,
});
