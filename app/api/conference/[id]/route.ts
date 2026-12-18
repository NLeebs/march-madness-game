import { getConferenceById } from "@/application/useCases";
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
    const conference = await getConferenceById(id);
    return NextResponse.json(conference, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/conference/${id}`);
  }
}
