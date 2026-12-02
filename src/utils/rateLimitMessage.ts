import type { RateLimitError } from "@/utils/errorHandling";

/** "in a minute", "in 25 minutes", "in about an hour", "in about 5 hours". */
const tryAgainIn = (seconds: number): string => {
  if (seconds <= 60) return "in a minute";
  if (seconds < 3600) return `in ${Math.ceil(seconds / 60)} minutes`;
  const hours = Math.round(seconds / 3600);
  return hours <= 1 ? "in about an hour" : `in about ${hours} hours`;
};

/**
 * The toast text for a 429, by which limit the server hit. Daily windows reset
 * at UTC midnight (often the same evening in the US), so the wait comes from
 * the server's retry time.
 */
export const rateLimitMessage = (error: RateLimitError): string => {
  switch (error.window) {
    case "minute":
      return "Too many games from your network. Try again in a minute.";
    case "day":
      return `Too many games from your network today. Try again ${tryAgainIn(error.retryAfterSeconds)}.`;
    case "global":
      return `The game is very busy today. Try again ${tryAgainIn(error.retryAfterSeconds)}.`;
  }
};
