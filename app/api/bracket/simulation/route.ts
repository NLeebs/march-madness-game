import { NextRequest, NextResponse } from "next/server";
import { playTournament } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling/errorHandler";
import {
  validateRequest,
  validateMethod,
  validateContentType,
  validateOrigin,
  combineMiddleware,
} from "@/utils/errorHandling";
import { getAllowedOrigins } from "@/utils/api/allowedOrigins";
import { enforceRateLimit } from "@/utils/api/rateLimit";
import { getSessionUserId } from "@/utils/api/getSessionUserId";
import { SimulationRequestSchema } from "./schema";

const securityMiddleware = combineMiddleware(
  validateMethod(["POST"]),
  validateContentType(["application/json"]),
  validateOrigin(getAllowedOrigins(), true),
);

export async function POST(req: NextRequest) {
  try {
    await securityMiddleware(req);

    const body = await validateRequest(SimulationRequestSchema)(req);

    // Limits are per IP in Postgres (utils/api/rateLimit.ts).
    await enforceRateLimit(req, "tournament");

    // The session decides who owns the bracket; the body's anonUserId only
    // counts for logged-out players.
    const userId = await getSessionUserId();
    const anonUserId = userId ? null : (body.anonUserId ?? null);

    const result = await playTournament({
      fieldToken: body.fieldToken,
      picks: body.picks,
      userId,
      anonUserId,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error, "/api/bracket/simulation");
  }
}
