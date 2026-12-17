import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

type CookieToSet = Parameters<SetAllCookies>[0][number];

export async function refreshSupabaseSession(
  request: NextRequest
): Promise<NextResponse> {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });
  // setAll can run more than once per request (a refresh, then a sign-out), and
  // @supabase/ssr passes the cache headers only on the first call. Each call
  // rebuilds the response so the route sees the new request cookies, so keep
  // everything written so far and put it all back on.
  const cookiesWritten: CookieToSet[] = [];
  const headersWritten: Record<string, string> = {};

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          cookiesWritten.push(...cookiesToSet);
          // Keeps a response carrying a refreshed session out of shared (CDN) caches.
          Object.assign(headersWritten, headers);

          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesWritten.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
          Object.entries(headersWritten).forEach(([key, value]) =>
            response.headers.set(key, value)
          );
        },
      },
    }
  );

  await supabase.auth.getUser();

  return response;
}
