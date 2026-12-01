// Not exported from the src/utils barrel: the crash pages import that barrel and
// must load even when the Supabase client cannot (globalErrorIsolation.test.tsx).
import { toast } from "sonner";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { AppError } from "@/utils/errorHandling";

/** The 401 codes the server sends when it rejects the session (requireSignedIn, authorizeUserAccess). */
const SESSION_ENDED_CODES = new Set(["SIGN_IN_REQUIRED", "UNAUTHORIZED_USER_ACCESS"]);

/**
 * True when the server says the browser's session is no longer valid. A 503
 * AUTH_UNAVAILABLE (Auth outage) or a 403 (signed in as someone else) is not.
 */
export function isSessionEndedError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.statusCode === 401 &&
    error.code !== undefined &&
    SESSION_ENDED_CODES.has(error.code)
  );
}

/**
 * Signs out in this browser only, which makes the private layout send the
 * player home, and says why. Many queries fail together, so the toast has a
 * fixed id and shows once. Never throws: it runs from a QueryCache callback.
 */
export async function endExpiredSession(): Promise<void> {
  try {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) console.error("Local sign-out failed:", error);
  } catch (error) {
    console.error("Local sign-out failed:", error);
  }
  toast.info("Your session ended. Please log in again.", { id: "session-ended" });
}
