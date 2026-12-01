import { useQuery, type QueryKey, type UseQueryResult } from "@tanstack/react-query";
import { apiGet } from "@/src/utils";
import { AppError } from "@/utils/errorHandling";

/** TanStack's default retry count, kept for failures worth retrying. */
const MAX_RETRIES = 3;

/**
 * The app's query retry policy (createQueryClient): TanStack's default, except
 * a 401 or 403, where the session is missing or not allowed and asking again
 * won't change that.
 */
export function retryApiQuery(failureCount: number, error: Error): boolean {
  if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) return false;
  return failureCount < MAX_RETRIES;
}

/**
 * The resolved return type of a use case, for typing what its API route sends.
 * Import the use case with `import type` so no server code reaches the client.
 */
export type ResultOf<F extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<F>>;

/** useQuery over apiGet: fetches `path` under `queryKey`; a failure carries the server's reason. */
export function useApiQuery<T>(
  queryKey: QueryKey,
  path: string,
  action: string,
  options: { enabled?: boolean } = {},
): UseQueryResult<T, Error> {
  return useQuery<T>({
    queryKey,
    queryFn: () => apiGet<T>(path, action),
    enabled: options.enabled ?? true,
  });
}
