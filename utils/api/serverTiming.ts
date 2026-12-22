/**
 * Per-request phase timings for the standard `Server-Timing` response header
 * (visible in browser devtools). Only fixed phase names and durations leave
 * the server.
 */
export type ServerTimingPhase =
  | "checks"
  | "ratelimit"
  | "token"
  | "session"
  | "verify"
  | "load"
  | "rules"
  | "year"
  | "snapshot"
  | "stats"
  | "teams"
  | "rounds"
  | "points"
  | "sim"
  | "sign"
  | "save"
  | "count";

export interface ServerTiming {
  /** Runs fn and records how long it took, even when it throws. */
  time<T>(phase: ServerTimingPhase, fn: () => T | Promise<T>): Promise<T>;
  /** Finished phases in start order, then `total` (time since creation). */
  header(): string;
}

const format = (name: string, ms: number) => `${name};dur=${ms.toFixed(1)}`;

export function createServerTiming(
  now: () => number = () => performance.now()
): ServerTiming {
  const start = now();
  const phases: { name: ServerTimingPhase; dur: number | null }[] = [];
  return {
    async time(phase, fn) {
      const entry: { name: ServerTimingPhase; dur: number | null } = {
        name: phase,
        dur: null,
      };
      phases.push(entry);
      const began = now();
      try {
        return await fn();
      } finally {
        entry.dur = now() - began;
      }
    },
    header() {
      return [
        ...phases.flatMap((p) => (p.dur === null ? [] : [format(p.name, p.dur)])),
        format("total", now() - start),
      ].join(", ");
    },
  };
}

/** Default for callers that don't measure: runs fn, records nothing. */
export const noServerTiming: ServerTiming = {
  async time(_phase, fn) {
    return fn();
  },
  header() {
    return "";
  },
};

export function withServerTiming<R extends Response>(
  response: R,
  timing: ServerTiming
): R {
  response.headers.set("Server-Timing", timing.header());
  return response;
}
