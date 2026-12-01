import * as Sentry from "@sentry/nextjs";
import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { AppError } from "@/utils/errorHandling";

/**
 * Statuses Auth answers for a logged-out caller: 400 (no session), 401
 * (expired or invalid token), 403 (deleted user or session). Other 4xx, such
 * as 429 rate limiting or a proxy's refusal, say nothing about the session.
 */
const LOGGED_OUT_STATUSES = new Set([400, 401, 403]);

/** True when an Auth error means the caller is logged out, not that Auth failed. */
export function isLoggedOutError(error: { status?: number }): boolean {
  return typeof error.status === "number" && LOGGED_OUT_STATUSES.has(error.status);
}

/** Reports an Auth failure that is not a plain logged-out answer. Never throws. */
export function reportAuthFailure(error: unknown, source: string): void {
  try {
    Sentry.captureException(error, { tags: { source } });
  } catch {
    // Reporting must never break the request.
  }
}

type GetUserResult = Awaited<
  ReturnType<ReturnType<typeof createSupabaseServerClient>["auth"]["getUser"]>
>;

/**
 * The signed-in user's id, or undefined when logged out. When Auth fails
 * (any other error, or getUser throwing) it reports the failure under `source`
 * and throws 503 AUTH_UNAVAILABLE, so a signed-in player is not told to sign in.
 */
export async function signedInUserIdOrAuthUnavailable(source: string): Promise<string | undefined> {
  let result: GetUserResult;
  try {
    result = await createSupabaseServerClient().auth.getUser();
  } catch (error) {
    throw authUnavailable(error, source);
  }
  const { data, error } = result;
  if (error) {
    if (isLoggedOutError(error)) return undefined;
    throw authUnavailable(error, source);
  }
  return data.user?.id;
}

function authUnavailable(cause: unknown, source: string): AppError {
  reportAuthFailure(cause, source);
  return new AppError(
    "Sign-in check is unavailable, try again shortly",
    503,
    true,
    "AUTH_UNAVAILABLE",
  );
}
