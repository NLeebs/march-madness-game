import {
  getScoringRuleIdByYearId,
  type TournamentScoringRulesResponse,
} from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    const tournamentScoringRuleId = await getScoringRuleIdByYearId(yearId);

    return NextResponse.json(
      {
        tournamentScoringRuleId,
        message: "Tournament scoring rules ID received",
      } satisfies TournamentScoringRulesResponse,
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(
      error,
      `/api/tournament_scoring_rules/${yearId}`,
    );
  }
}
