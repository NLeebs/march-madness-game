import { getTeamStatisticsByYearId } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    const teamStats = await getTeamStatisticsByYearId(yearId);
    return NextResponse.json(teamStats, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/team-statistics/${yearId}`);
  }
}
