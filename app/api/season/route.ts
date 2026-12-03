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

const securityMiddleware = combineMiddleware(
  validateMethod(["POST"]),
  validateContentType(["application/json"]),
  validateOrigin(getAllowedOrigins(), true),
);

export async function POST(req: NextRequest) {
  try {
    await securityMiddleware(req);

    // Cheap per-instance cap, before the body is read.
    enforceBurstLimit(req, "season");

    const body = await validateRequest(SeasonRequestSchema)(req);

    // Limits are per IP in Postgres (utils/api/rateLimit.ts).
    await enforceRateLimit(req, "season");

    const result = await playSeason({ yearId: body.yearId as string });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return handleApiError(error, "/api/season");
  }
}
