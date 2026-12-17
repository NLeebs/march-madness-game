import { type NextRequest } from "next/server";
import { refreshSupabaseSession } from "@/utils/supabase";

export async function middleware(request: NextRequest) {
  return await refreshSupabaseSession(request);
}

export const config = {
  // api/years and api/rounds are skipped: they send `Cache-Control: public`
  // and read no session, so a refreshed session cookie must never ride on them.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|monitoring|api/(?:years|rounds)$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
