import { AppError, RateLimitError, type RateLimitWindow } from "@/utils/errorHandling";

/** The parts of handleApiError's JSON body that say why a request failed. */
type ApiErrorReason = {
  message: string;
  code?: string;
  details?: { field: string; message: string }[];
  rateLimit?: { retryAfterSeconds: number; window: RateLimitWindow };
};

/**
 * An AppError carrying the server's reason (message, code, failing fields), so
 * a crash report says why the server refused: "Failed to <action> (<status>
 * <code>): <message> [<field>: <message>; ...]". Tolerates a body that is not
 * handleApiError's JSON (e.g. a proxy's HTML page). Every 429 is a
 * RateLimitError (a toast, never the crash screen); one that is not from our
 * limiter (e.g. Vercel's firewall) counts as a minute limit.
 */
export async function apiError(response: Response, action: string): Promise<AppError> {
  const reason = await readApiErrorReason(response);
  if (!reason) {
    const message = `Failed to ${action} (${response.status})`;
    if (response.status === 429) return fallbackRateLimitError(response, message);
    return new AppError(message, response.status);
  }
  const status = reason.code ? `${response.status} ${reason.code}` : `${response.status}`;
  const fields = reason.details?.length
    ? ` [${reason.details.map((d) => `${d.field}: ${d.message}`).join("; ")}]`
    : "";
  const message = `Failed to ${action} (${status}): ${reason.message}${fields}`;
  if (response.status === 429 && reason.code === "RATE_LIMIT_EXCEEDED" && reason.rateLimit) {
    return new RateLimitError(reason.rateLimit.retryAfterSeconds, reason.rateLimit.window, message);
  }
  if (response.status === 429) return fallbackRateLimitError(response, message);
  return new AppError(
    message,
    response.status,
    true,
    reason.code
  );
}

/** A 429 without our limiter's details: a minute limit, waiting Retry-After seconds (else 60). */
function fallbackRateLimitError(response: Response, message: string): RateLimitError {
  const retryAfter = Number(response.headers.get("Retry-After"));
  const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60;
  return new RateLimitError(retryAfterSeconds, "minute", message);
}

async function readApiErrorReason(response: Response): Promise<ApiErrorReason | undefined> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  const error: unknown = body.error;
  if (typeof error !== "object" || error === null) return undefined;
  if (!("message" in error) || typeof error.message !== "string") return undefined;
  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
  const details =
    "details" in error && Array.isArray(error.details)
      ? error.details.filter(isFieldDetail)
      : undefined;
  const rateLimit =
    "details" in error && !Array.isArray(error.details) ? readRateLimit(error.details) : undefined;
  return { message: error.message, code, details, rateLimit };
}

function readRateLimit(details: unknown): ApiErrorReason["rateLimit"] {
  if (typeof details !== "object" || details === null) return undefined;
  if (!("retryAfterSeconds" in details) || !("window" in details)) return undefined;
  const { retryAfterSeconds, window } = details;
  if (typeof retryAfterSeconds !== "number" || !(retryAfterSeconds > 0)) return undefined;
  if (window !== "minute" && window !== "day" && window !== "global") return undefined;
  return { retryAfterSeconds, window };
}

function isFieldDetail(detail: unknown): detail is { field: string; message: string } {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "field" in detail &&
    typeof detail.field === "string" &&
    "message" in detail &&
    typeof detail.message === "string"
  );
}
