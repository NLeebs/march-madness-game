import { getConferenceById } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    await requireSignedIn();
    const { id } = params;
    const conference = await getConferenceById(id);
    return NextResponse.json(conference, { status: 200 });
  } catch (error) {
    return handleApiError(error, `/api/conference/${params.id}`);
  }
}
