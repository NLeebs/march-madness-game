import { getTeamById } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    await requireSignedIn();
    const team = await getTeamById(id);
    return NextResponse.json(team, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/team/${id}`);
  }
}
