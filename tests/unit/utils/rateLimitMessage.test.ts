import { describe, it, expect } from "vitest";
import { RateLimitError } from "@/utils/errorHandling";
import { rateLimitMessage } from "@/src/utils/rateLimitMessage";

describe("rateLimitMessage", () => {
  it("minute", () => {
    expect(rateLimitMessage(new RateLimitError(30, "minute"))).toBe(
      "Too many games from your network. Try again in a minute."
    );
  });
  it("day", () => {
    expect(rateLimitMessage(new RateLimitError(3600, "day"))).toBe(
      "Too many games from your network today. Try again tomorrow."
    );
  });
  it("global", () => {
    expect(rateLimitMessage(new RateLimitError(3600, "global"))).toBe(
      "The game is very busy today. Try again tomorrow."
    );
  });
});
