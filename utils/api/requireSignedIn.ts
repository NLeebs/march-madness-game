import { createSupabaseServerClient } from "@/infrastructure/db/supabaseServer";
import { UnauthorizedError } from "@/utils/errorHandling";

/**
 * The signed-in user's id; throws 401 SIGN_IN_REQUIRED otherwise. Guards the
 * dashboard-only endpoints, which the browser hides from logged-out players
 * but anyone could call. An Auth outage also counts as not signed in.
 */
export async function requireSignedIn(): Promise<string> {
  let userId: string | undefined;
  try {
    const {
      data: { user },
      error,
    } = await createSupabaseServerClient().auth.getUser();
    if (!error) userId = user?.id;
  } catch {
    // Treated like no session below.
  }

  if (!userId)
    throw new UnauthorizedError(
      "Sign in to view the dashboards",
      "SIGN_IN_REQUIRED",
    );

  return userId;
}
