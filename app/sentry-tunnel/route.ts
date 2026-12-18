// Vercel builds rewrite Sentry envelope requests (the browser sends them to /monitoring) here; having
// this file stops withSentryConfig generating its own. It forwards envelopes only for the server SDK's
// DSN (ours), so the domain can't relay reports for other Sentry projects.
export { POST } from "@sentry/nextjs/tunnel";
