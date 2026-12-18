import { getUserTotalStatsByYearId } from "@/application/useCases";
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
    const userTotalStats = await getUserTotalStatsByYearId(userId, yearId);
    return NextResponse.json(userTotalStats, { status: 200 });
  } catch (error) {
    return handleApiError(
      error,
      `/api/user-statistics/${userId}/${yearId}`,
    );
  }
}
