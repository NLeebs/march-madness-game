import { NextRequest, NextResponse } from "next/server";
import { playSeason } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling/errorHandler";
import {
  validateRequest,
  validateMethod,
  validateContentType,
  validateOrigin,
  combineMiddleware,
} from "@/utils/errorHandling";
import { getAllowedOrigins } from "@/utils/api/allowedOrigins";
import { enforceBurstLimit, enforceRateLimit } from "@/utils/api/rateLimit";
import { SeasonRequestSchema } from "./schema";
import { createServerTiming, withServerTiming } from "@/utils/api/serverTiming";

const securityMiddleware = combineMiddleware(
  validateMethod(["POST"]),
  validateContentType(["application/json"]),
  validateOrigin(getAllowedOrigins(), true),
);

export async function POST(req: NextRequest) {
  const timing = createServerTiming();
  try {
    const body = await timing.time("checks", async () => {
      await securityMiddleware(req);

      // Cheap per-instance cap, before the body is read.
      enforceBurstLimit(req, "season");

      return validateRequest(SeasonRequestSchema)(req);
    });

    // Limits are per IP in Postgres (utils/api/rateLimit.ts).
    await timing.time("ratelimit", () => enforceRateLimit(req, "season"));

    const result = await playSeason({ yearId: body.yearId as string }, timing);

    return withServerTiming(NextResponse.json(result, { status: 200 }), timing);
  } catch (error) {
    return withServerTiming(handleApiError(error, "/api/season"), timing);
  }
}
