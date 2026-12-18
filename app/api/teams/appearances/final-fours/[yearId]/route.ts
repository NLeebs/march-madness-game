import { NextRequest, NextResponse } from "next/server";
import { getTeamsInMostFinalFoursByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const teamsInMostFinalFours = await getTeamsInMostFinalFoursByYear(yearId);
    return NextResponse.json(teamsInMostFinalFours, { status: 200 });
  } catch (error) {
    return handleApiError(
      error,
      `/api/teams/appearances/final-fours/${yearId}`,
    );
  }
}
