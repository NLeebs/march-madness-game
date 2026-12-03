import * as Sentry from "@sentry/nextjs";
import { GameDataError } from "@/src/functions/generic";
import type { GameCrashContext } from "./gameCrashContext";

export type CrashBoundary = "game" | "route" | "global";

export type CrashContext = {
  boundary: CrashBoundary;
  game?: GameCrashContext;
  userId?: string;
  anonUserId?: string;
  /** Next.js error digest, which links a client crash to its server log line. */
  digest?: string;
};

// Error objects already sent, so the error pages' report effect, which StrictMode
// runs twice in dev, sends their error once. It does not merge separate errors:
// an effect that throws on each of StrictMode's two runs throws two objects, and
// GameErrorBoundary reports both.
const reported = new WeakSet<object>();

/** Sends one crash to Sentry with its context, once per error object. Never throws. */
export function reportCrash(error: unknown, context: CrashContext): void {
  const isObject = typeof error === "object" && error !== null;
  if (isObject && reported.has(error)) return;
  try {
    Sentry.withScope((scope) => {
      scope.setTag("boundary", context.boundary);
      if (context.digest) scope.setTag("digest", context.digest);
      if (context.game) scope.setContext("game", context.game);
      if (error instanceof GameDataError) scope.setContext("gameData", error.details);
      if (context.userId) scope.setUser({ id: context.userId });
      else if (context.anonUserId) scope.setTag("anon_user_id", context.anonUserId);
      Sentry.captureException(error);
    });
    if (isObject) reported.add(error);
  } catch {
    // Reporting must never break the crash screen.
  }
}
