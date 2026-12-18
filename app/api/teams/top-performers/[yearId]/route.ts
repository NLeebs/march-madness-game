import { NextRequest, NextResponse } from "next/server";
import { getTopPerformingTeamsByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const topPerformingTeams = await getTopPerformingTeamsByYear(yearId);
    return NextResponse.json(topPerformingTeams, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/teams/top-performers/${yearId}`);
  }
}
