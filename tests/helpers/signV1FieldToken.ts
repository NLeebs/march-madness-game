import { createHmac } from "crypto";
import type { TournamentField } from "@/src/functions/tournament/simulateTournament";

/** Builds a field token in the old v1 format (no snapshot id), as one issued before v2 shipped. */
export function signV1FieldToken(
  { yearId, field }: { yearId: string; field: TournamentField },
  secret: string,
  now: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, yearId, field, iat: Math.floor(now / 1000) }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}
