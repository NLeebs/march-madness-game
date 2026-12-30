export const MONITOR_SLUG = "team-stats-job";
/** When the workflow runs: `.github/workflows/team-stats.yml` must have the same line. */
export const MONITOR_CRON = "17 11 * * *";

const TIMEOUT_MS = 30_000;

/** Sent with every check-in, so the monitor creates itself. Durations in minutes. */
const MONITOR = {
  schedule: { type: "crontab", value: MONITOR_CRON },
  timezone: "UTC",
  checkin_margin: 720,
  max_runtime: 30,
  failure_issue_threshold: 2,
  recovery_threshold: 1,
};

/**
 * Tells Sentry that the job ran. When two days in a row lack this, Sentry alerts the owner.
 * Null when Sentry took it, otherwise what went wrong. Never throws.
 */
export async function sendCheckIn(dsn: string | undefined, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!dsn) return "SENTRY_DSN is not set";
  const url = checkInUrl(dsn);
  if (!url) return "SENTRY_DSN is not a Sentry DSN";
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "ok", monitor_config: MONITOR }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? null : `Sentry answered ${response.status}: ${await response.text()}`;
  } catch (error) {
    return `Sentry can't be reached: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** A DSN is https://<public key>@<host>/<project id>. */
function checkInUrl(dsn: string): string | null {
  if (!URL.canParse(dsn)) return null;
  const { protocol, host, username, pathname } = new URL(dsn);
  const project = /^\/(\d+)$/.exec(pathname)?.[1];
  if (!username || !project) return null;
  return `${protocol}//${host}/api/${project}/cron/${MONITOR_SLUG}/${username}/`;
}
