import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { AppError, UnauthorizedError } from "@/utils/errorHandling";
import { isLoggedOutError, reportAuthFailure } from "./authFailure";

/**
 * The signed-in user's id; throws 401 SIGN_IN_REQUIRED otherwise. Guards the
 * dashboard-only endpoints, which the browser hides from logged-out players
 * but anyone could call.
 *
 * An Auth outage (non-4xx error, or getUser throwing) is reported to Sentry and
 * answered with 503 AUTH_UNAVAILABLE, so a signed-in player is not told to sign in.
 */
export async function requireSignedIn(): Promise<string> {
  let userId: string | undefined;
  try {
    const {
      data: { user },
      error,
    } = await createSupabaseServerClient().auth.getUser();
    if (error) {
      if (!isLoggedOutError(error)) throw authUnavailable(error);
    } else {
      userId = user?.id;
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw authUnavailable(error);
  }

  if (!userId)
    throw new UnauthorizedError(
      "Sign in to view the dashboards",
      "SIGN_IN_REQUIRED",
    );

  return userId;
}

function authUnavailable(cause: unknown): AppError {
  reportAuthFailure(cause, "requireSignedIn");
  return new AppError(
    "Sign-in check is unavailable, try again shortly",
    503,
    true,
    "AUTH_UNAVAILABLE",
  );
}
