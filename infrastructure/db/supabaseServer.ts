import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/types/database";

// Stays synchronous: repositories create the client in their constructors. Next 16's cookies()
// returns a promise, so the cookie callbacks await it (@supabase/ssr accepts async callbacks).
export function createSupabaseServerClient() {
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        async getAll() {
          return (await cookies()).getAll();
        },
        // The no-cache headers @supabase/ssr hands setAll are not set here: route handlers can't
        // set response headers through the cookie store, and the proxy (proxy.ts) has already
        // refreshed the session and sent those headers with the refreshed cookies.
        async setAll(cookiesToSet) {
          const cookieStore = await cookies();
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored: the proxy refreshes user sessions.
          }
        },
      },
    }
  );
}
