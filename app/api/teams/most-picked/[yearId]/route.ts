import { NextRequest, NextResponse } from "next/server";
import { getTopPickedTeamsByYear } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const topPickedTeams = await getTopPickedTeamsByYear(yearId);
    return NextResponse.json(topPickedTeams, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/teams/most-picked/${yearId}`);
  }
}
