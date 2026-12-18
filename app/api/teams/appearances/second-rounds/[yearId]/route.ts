import { NextRequest, NextResponse } from "next/server";
import { getTeamsInMostSecondRoundsByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const teamsInMostSecondRounds =
      await getTeamsInMostSecondRoundsByYear(yearId);
    return NextResponse.json(teamsInMostSecondRounds, { status: 200 });
  } catch (error) {
    return handleApiError(
      error,
      `/api/teams/appearances/second-rounds/${yearId}`,
    );
  }
}
