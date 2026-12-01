import { UnauthorizedError } from "@/utils/errorHandling";
import { signedInUserIdOrAuthUnavailable } from "./authFailure";

/**
 * The signed-in user's id; throws 401 SIGN_IN_REQUIRED otherwise. Guards the
 * dashboard-only endpoints, which the browser hides from logged-out players
 * but anyone could call.
 *
 * An Auth failure (not a logged-out answer) is reported to Sentry and answered
 * with 503 AUTH_UNAVAILABLE, so a signed-in player is not told to sign in.
 */
export async function requireSignedIn(): Promise<string> {
  const userId = await signedInUserIdOrAuthUnavailable("requireSignedIn");

  if (!userId)
    throw new UnauthorizedError(
      "Sign in to view the dashboards",
      "SIGN_IN_REQUIRED",
    );

  return userId;
}
