import { getRounds } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";

// Reads through the session client (cookies), so never prerender at build time.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const rounds = await getRounds();
    return NextResponse.json(rounds, { status: 200 });
  } catch (error) {
    return handleApiError(error, "/api/rounds");
  }
}
