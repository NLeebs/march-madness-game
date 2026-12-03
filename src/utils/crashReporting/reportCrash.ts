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

// Error objects already sent. StrictMode runs the error pages' report effects
// twice in dev, and a boundary can catch the same error twice; send it once.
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
