import { describe, expect, it } from "vitest";
import { apiError } from "@/src/utils/apiErrorReason";
import { isRateLimitError } from "@/utils/errorHandling";

const jsonResponse = (status: number, error: object) =>
  new Response(JSON.stringify({ success: false, error }), { status });

describe("apiError", () => {
  it("turns a 429 with details into a RateLimitError", async () => {
    const e = await apiError(
      jsonResponse(429, {
        message: "Too many requests, please try again later",
        code: "RATE_LIMIT_EXCEEDED",
        statusCode: 429,
        details: { retryAfterSeconds: 3600, window: "day" },
      }),
      "play tournament"
    );
    expect(isRateLimitError(e)).toBe(true);
    if (!isRateLimitError(e)) return;
    expect(e.window).toBe("day");
    expect(e.retryAfterSeconds).toBe(3600);
    expect(e.statusCode).toBe(429);
    expect(e.message).toBe(
      "Failed to play tournament (429 RATE_LIMIT_EXCEEDED): Too many requests, please try again later"
    );
  });

  it("keeps a 429 without valid details a plain AppError", async () => {
    const e = await apiError(
      jsonResponse(429, { message: "slow down", code: "RATE_LIMIT_EXCEEDED" }),
      "x"
    );
    expect(isRateLimitError(e)).toBe(false);
    expect(e.statusCode).toBe(429);
  });

  it("keeps a 429 HTML body a plain AppError", async () => {
    const e = await apiError(new Response("<html>429</html>", { status: 429 }), "x");
    expect(isRateLimitError(e)).toBe(false);
    expect(e.statusCode).toBe(429);
  });

  it("leaves validation messages unchanged", async () => {
    const e = await apiError(
      jsonResponse(400, {
        message: "Validation error",
        code: "VALIDATION_ERROR",
        details: [{ field: "a.b", message: "Required" }],
      }),
      "save"
    );
    expect(e.message).toBe("Failed to save (400 VALIDATION_ERROR): Validation error [a.b: Required]");
  });
});
