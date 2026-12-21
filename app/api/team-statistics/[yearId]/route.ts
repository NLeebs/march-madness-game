import { getTeamStatisticsByYearId } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";
import { createServerTiming, withServerTiming } from "@/utils/api/serverTiming";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const timing = createServerTiming();
  const { yearId } = await params;
  try {
    const teamStats = await getTeamStatisticsByYearId(yearId, timing);
    return withServerTiming(NextResponse.json(teamStats, { status: 200 }), timing);
  } catch (error) {
    return withServerTiming(
      handleApiError(error, `/api/team-statistics/${yearId}`),
      timing
    );
  }
}
