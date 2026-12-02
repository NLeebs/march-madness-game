import { describe, it, expect } from "vitest";
import { RateLimitError } from "@/utils/errorHandling";
import { rateLimitMessage } from "@/src/utils";

describe("rateLimitMessage", () => {
  it("minute", () => {
    expect(rateLimitMessage(new RateLimitError(30, "minute"))).toBe(
      "Too many games from your network. Try again in a minute."
    );
  });

  // The daily windows reset at UTC midnight, often the same evening in the US,
  // so the wait comes from the server's retry time, never "tomorrow".
  it("day, hours away", () => {
    expect(rateLimitMessage(new RateLimitError(5 * 3600 - 100, "day"))).toBe(
      "Too many games from your network today. Try again in about 5 hours."
    );
  });
  it("day, about an hour away", () => {
    expect(rateLimitMessage(new RateLimitError(3900, "day"))).toBe(
      "Too many games from your network today. Try again in about an hour."
    );
  });
  it("day, minutes away", () => {
    expect(rateLimitMessage(new RateLimitError(25 * 60, "day"))).toBe(
      "Too many games from your network today. Try again in 25 minutes."
    );
  });
  it("day, under a minute away", () => {
    expect(rateLimitMessage(new RateLimitError(20, "day"))).toBe(
      "Too many games from your network today. Try again in a minute."
    );
  });
  it("global", () => {
    expect(rateLimitMessage(new RateLimitError(10 * 3600, "global"))).toBe(
      "The game is very busy today. Try again in about 10 hours."
    );
  });
});
