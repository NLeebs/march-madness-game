export type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Reads every row through `page(from, to)` (an inclusive PostgREST `.range`), `size` rows at a
 * time, because PostgREST returns at most 1,000 rows per request. The query must be ordered.
 */
export async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  size = 1000,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(`Failed to read rows: ${error.message}`);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}
