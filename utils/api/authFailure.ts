import * as Sentry from "@sentry/nextjs";

/** A 4xx from Auth (no session, expired or invalid token, deleted user) means logged out. */
export function isLoggedOutError(error: { status?: number }): boolean {
  return typeof error.status === "number" && error.status >= 400 && error.status < 500;
}

/** Reports an Auth failure that is not a plain logged-out answer. Never throws. */
export function reportAuthFailure(error: unknown, source: string): void {
  try {
    Sentry.captureException(error, { tags: { source } });
  } catch {
    // Reporting must never break the request.
  }
}
