import { NextRequest, NextResponse } from "next/server";
import { getFirstRoundSeedMatchupUpsetPercentageByYearId } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { requireSignedIn } from "@/utils/api/requireSignedIn";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ yearId: string }> },
) {
  const { yearId } = await params;
  try {
    await requireSignedIn();
    const firstRoundSeedMatchupUpsetPercentages =
      await getFirstRoundSeedMatchupUpsetPercentageByYearId(yearId);
    return NextResponse.json(firstRoundSeedMatchupUpsetPercentages, {
      status: 200,
    });
  } catch (error) {
    return handleApiError(
      error,
      `/api/seeds/first-round/upset-percentage/${yearId}`,
    );
  }
}
