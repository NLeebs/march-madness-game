import { QueryClient } from "@tanstack/react-query";
import { retryApiQuery } from "@/src/hooks/useApiQuery";

/** The app's QueryClient: queries retry like TanStack's default, but never a 401 or 403. */
export function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: retryApiQuery } } });
}
