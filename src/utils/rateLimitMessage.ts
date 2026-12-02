import type { RateLimitError } from "@/utils/errorHandling";

/** The toast text for a 429, by which limit the server hit. */
export const rateLimitMessage = (error: RateLimitError): string => {
  switch (error.window) {
    case "minute":
      return "Too many games from your network. Try again in a minute.";
    case "day":
      return "Too many games from your network today. Try again tomorrow.";
    case "global":
      return "The game is very busy today. Try again tomorrow.";
  }
};
