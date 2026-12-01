import { ForbiddenError, UnauthorizedError } from "@/utils/errorHandling";
import { signedInUserIdOrAuthUnavailable } from "./authFailure";

/**
 * Allows only the signed-in user's own data: 401 when logged out, 403 for
 * another user's id. An Auth failure is reported and answered with 503
 * AUTH_UNAVAILABLE (as in requireSignedIn).
 */
export async function authorizeUserAccess(userId: string): Promise<void> {
  const signedInUserId = await signedInUserIdOrAuthUnavailable("authorizeUserAccess");

  if (!signedInUserId)
    throw new UnauthorizedError(
      "Authentication required to access user data",
      "UNAUTHORIZED_USER_ACCESS",
    );

  if (signedInUserId !== userId)
    throw new ForbiddenError(
      "You are not allowed to access another user's data",
      "FORBIDDEN_USER_ACCESS",
    );
}
