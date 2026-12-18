import { NextRequest, NextResponse } from "next/server";
import { getTeamsMostUpsetProneByYearId } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const teamsMostUpsetProne = await getTeamsMostUpsetProneByYearId(yearId);
    return NextResponse.json(teamsMostUpsetProne, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/teams/upsets/prone/${yearId}`);
  }
}
