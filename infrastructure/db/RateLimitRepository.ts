import { createSupabaseServiceRoleClient } from "@/infrastructure/db/supabaseServiceRole";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export type RateLimitCheck = {
  key: string;
  windowSeconds: number;
  limit: number;
  /** false: only check the counter (denied once it holds `limit`), don't add to it. */
  increment: boolean;
};

export type RateLimitResult = {
  deniedKey: string | null;
  retryAfterSeconds: number | null;
};

/**
 * The second service-role repository: `check_rate_limits` is executable by
 * service_role alone, so anon callers cannot spend another IP's budget.
 */
export class RateLimitRepository {
  private supabase: SupabaseClient<Database>;

  constructor() {
    this.supabase = createSupabaseServiceRoleClient();
  }

  /** Counts one hit against every counted check; reports the first key over its limit, if any. */
  async check(checks: RateLimitCheck[]): Promise<RateLimitResult> {
    const { data, error } = await this.supabase.rpc("check_rate_limits", {
      p_keys: checks.map((check) => check.key),
      p_window_seconds: checks.map((check) => check.windowSeconds),
      p_limits: checks.map((check) => check.limit),
      p_increments: checks.map((check) => check.increment),
    });

    if (error) {
      throw new Error("Failed to check rate limit: " + error.message);
    }

    const row = data?.[0];
    if (!row) {
      throw new Error("Failed to check rate limit: no result");
    }

    return {
      deniedKey: row.denied_key,
      retryAfterSeconds: row.retry_after_seconds,
    };
  }
}
