// Not exported from the src/utils barrel: app/global-error.tsx reaches that barrel
// through CrashScreen's Button (cn) and must load even when the Supabase client
// cannot (globalErrorIsolation.test.tsx).
import { toast } from "sonner";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { AppError } from "@/utils/errorHandling";

/** The 401 codes the server sends when it rejects the session (requireSignedIn, authorizeUserAccess). */
const SESSION_ENDED_CODES = new Set(["SIGN_IN_REQUIRED", "UNAUTHORIZED_USER_ACCESS"]);

/** The browser client's session cookies: sb-<project>-auth-token, split into .0, .1, ... when large. */
const AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

/**
 * Set while the player logs out on purpose. Requests still in flight then come
 * back 401, and those must not say "your session ended".
 */
let signedOutDeliberately = false;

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

/** Call before a deliberate logout, so the 401s it causes show no toast. */
export function noteDeliberateSignOut(): void {
  signedOutDeliberately = true;
}

/**
 * Whether this browser may still hold a session. A getSession error counts as
 * yes: auth-js keeps the session when a refresh fails for a retryable reason.
 */
async function mayHoldSession(): Promise<boolean> {
  try {
    const { data, error } = await supabase.auth.getSession();
    return data.session !== null || error !== null;
  } catch {
    return true;
  }
}

/** signOut({ scope: "local" }) still calls Auth's logout endpoint, so it can fail; the caller checks. */
async function trySignOutLocally(): Promise<void> {
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // mayHoldSession() afterwards says whether it worked.
  }
}

function clearAuthCookies(): void {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0].trim();
    if (AUTH_COOKIE.test(name)) document.cookie = `${name}=; path=/; max-age=0`;
  }
}

/**
 * Signs out in this browser only, which makes the private layout send the
 * player home, and says why. If the logout request fails, it removes the
 * session cookies and signs out again, which then needs no network. The toast
 * shows only once the session is gone; many queries fail together, so it has
 * a fixed id and shows once. Never throws: it runs from a QueryCache callback.
 */
export async function endExpiredSession(): Promise<void> {
  if (signedOutDeliberately) {
    if (!(await mayHoldSession())) return;
    signedOutDeliberately = false; // signed back in since
  }

  if (await mayHoldSession()) {
    await trySignOutLocally();
    if (await mayHoldSession()) {
      clearAuthCookies();
      await trySignOutLocally();
    }
    if (await mayHoldSession()) {
      console.error("Could not end the expired session in this browser");
      return;
    }
  }

  toast.info("Your session ended. Please log in again.", { id: "session-ended" });
}
