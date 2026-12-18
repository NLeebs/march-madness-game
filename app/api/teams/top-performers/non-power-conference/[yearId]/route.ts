import { NextRequest, NextResponse } from "next/server";
import { getTopPerformingNonPowerConferenceTeamsByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const topPerformingNonPowerConferenceTeams =
      await getTopPerformingNonPowerConferenceTeamsByYear(yearId);
    return NextResponse.json(topPerformingNonPowerConferenceTeams, {
      status: 200,
    });
  } catch (error) {
    return handleApiError(
      error,
      `/api/teams/top-performers/non-power-conference/${yearId}`,
    );
  }
}
