import { describe, it, expect } from "vitest";
import { SeasonRequestSchema } from "@/app/api/season/schema";

// zod 3's uuid check accepted any 8-4-4-4-12 hex id; zod 4's .uuid() also requires an
// RFC 9562 version and variant. Ids must keep being accepted as before (z.guid()).
const NON_RFC_ID = "11111111-1111-1111-1111-111111111111";

describe("SeasonRequestSchema", () => {
  it("accepts any hex id in uuid form, as before zod 4", () => {
    expect(SeasonRequestSchema.safeParse({ yearId: NON_RFC_ID }).success).toBe(true);
    expect(
      SeasonRequestSchema.safeParse({ yearId: "1aa0fa96-068d-40ae-b0a5-29b116c114ab" }).success
    ).toBe(true);
  });

  it("rejects an id that isn't in uuid form", () => {
    expect(SeasonRequestSchema.safeParse({ yearId: "not-a-uuid" }).success).toBe(false);
    expect(SeasonRequestSchema.safeParse({ yearId: NON_RFC_ID.slice(1) }).success).toBe(false);
  });
});
