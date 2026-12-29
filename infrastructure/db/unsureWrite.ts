/**
 * Statuses that don't say whether the database committed: 0 is no response at all,
 * the others are a gateway answering for it.
 */
const UNSURE_STATUSES = [0, 502, 503, 504];

/** The end of a failed write's message; `check` says how to find out whether it went through. */
export function unsureNote(status: number, check: string): string {
  return UNSURE_STATUSES.includes(status) ? ` (the write may have gone through; ${check})` : "";
}
