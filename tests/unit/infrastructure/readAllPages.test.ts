import { describe, it, expect } from "vitest";
import { readAllPages } from "@/infrastructure/db/readAllPages";

describe("readAllPages", () => {
  it("reads ranges until a short page", async () => {
    const all = Array.from({ length: 2500 }, (_, i) => i);
    const ranges: [number, number][] = [];
    const rows = await readAllPages(async (from, to) => {
      ranges.push([from, to]);
      return { data: all.slice(from, to + 1), error: null };
    });
    expect(rows).toEqual(all);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("asks once more after an exactly full last page", async () => {
    const all = Array.from({ length: 1000 }, (_, i) => i);
    let calls = 0;
    const rows = await readAllPages(async (from, to) => {
      calls++;
      return { data: all.slice(from, to + 1), error: null };
    });
    expect(rows).toHaveLength(1000);
    expect(calls).toBe(2);
  });

  it("throws the query's error", async () => {
    await expect(readAllPages(async () => ({ data: null, error: { message: "boom" } }))).rejects.toThrow("Failed to read rows: boom");
  });
});
