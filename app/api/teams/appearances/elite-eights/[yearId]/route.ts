import { NextRequest, NextResponse } from "next/server";
import { getTeamsInMostEliteEightsByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const teamsInMostEliteEights =
      await getTeamsInMostEliteEightsByYear(yearId);
    return NextResponse.json(teamsInMostEliteEights, { status: 200 });
  } catch (error) {
    return handleApiError(
      error,
      `/api/teams/appearances/elite-eights/${yearId}`,
    );
  }
}
