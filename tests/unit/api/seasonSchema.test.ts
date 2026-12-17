import { describe, it, expect } from "vitest";
import { SeasonRequestSchema } from "@/app/api/season/schema";

const YEAR_ID = "123e4567-e89b-42d3-a456-426614174000";
// zod 3's uuid check accepted any 8-4-4-4-12 hex id; zod 4's .uuid() also requires an
// RFC 9562 version and variant. Ids must keep being accepted as before (z.guid()).
const NON_RFC_ID = "11111111-1111-1111-1111-111111111111";

describe("SeasonRequestSchema", () => {
  it("accepts a uuid", () => {
    expect(SeasonRequestSchema.safeParse({ yearId: YEAR_ID }).success).toBe(true);
  });
  it("accepts any hex id in uuid form, as before zod 4", () => {
    expect(SeasonRequestSchema.safeParse({ yearId: NON_RFC_ID }).success).toBe(true);
  });
  it("rejects extra keys", () => {
    expect(
      SeasonRequestSchema.safeParse({ yearId: YEAR_ID, extra: 1 }).success
    ).toBe(false);
  });
  it("rejects a non-uuid", () => {
    expect(SeasonRequestSchema.safeParse({ yearId: "2024" }).success).toBe(false);
    expect(SeasonRequestSchema.safeParse({ yearId: NON_RFC_ID.slice(1) }).success).toBe(false);
  });
});
