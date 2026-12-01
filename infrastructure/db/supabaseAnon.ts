import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/**
 * A Supabase client with the anon key and no session: it never reads cookies,
 * so public reference data read through it (RLS as `anon`) can be cached
 * across requests (unstable_cache forbids cookies()).
 */
export function createSupabaseAnonClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
