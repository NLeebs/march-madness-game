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
import { verifyFieldToken } from "@/utils/api/fieldToken";
import {
  countSavedBracket,
  enforceBurstLimit,
  enforceRateLimit,
} from "@/utils/api/rateLimit";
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

    // Cheap per-instance cap, before the body is read or the token checked.
    enforceBurstLimit(req, "tournament");

    const body = await validateRequest(SimulationRequestSchema)(req);

    // A forged token can never save a bracket, so it spends no rate-limit budget.
    // The use case verifies it again.
    verifyFieldToken(body.fieldToken);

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

    // The site-wide cap counts saved brackets only (a preview saves none).
    if (result.bracketId !== null) await countSavedBracket();

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return handleApiError(error, "/api/bracket/simulation");
  }
}
