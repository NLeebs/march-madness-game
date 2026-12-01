import { getYears } from "@/application/useCases";
import { handleApiError } from "@/utils/errorHandling";
import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

// Rendered per request, so a build never fetches data. The data cache and the
// CDN keep the reads (Supabase and the whole Firebase
// team-statistics collection) to about one an hour.
export const dynamic = "force-dynamic";

const ONE_HOUR = 3600;
const cachedYears = unstable_cache(() => getYears(), ["years"], { revalidate: ONE_HOUR });

export async function GET(req: NextRequest) {
  try {
    const years = await cachedYears();
    return NextResponse.json(years, {
      status: 200,
      headers: { "Cache-Control": `public, s-maxage=${ONE_HOUR}, stale-while-revalidate=86400` },
    });
  } catch (error) {
    return handleApiError(error, "/api/years");
  }
}
