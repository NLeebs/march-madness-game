import { getUserBracketsByYearId } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { NextRequest, NextResponse } from "next/server";
import { authorizeUserAccess } from "@/utils/api/authorizeUserAccess";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string; yearId: string }> },
) {
  const { userId, yearId } = await params;
  try {
    await authorizeUserAccess(userId);
    const brackets = await getUserBracketsByYearId(userId, yearId);
    return NextResponse.json(brackets, { status: 200 });
  } catch (error) {
    return handleApiError(
      error,
      `/api/brackets/${userId}/${yearId}`,
    );
  }
}
