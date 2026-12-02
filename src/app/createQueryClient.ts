import { QueryCache, QueryClient } from "@tanstack/react-query";
import { retryApiQuery } from "@/src/hooks/useApiQuery";
import { endExpiredSession, isSessionEndedError } from "@/src/utils/endExpiredSession";

/**
 * The app's QueryClient: queries retry like TanStack's default, but never a 401
 * or 403, and a query the server answers "session ended" signs the player out.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        if (isSessionEndedError(error)) void endExpiredSession();
      },
    }),
    defaultOptions: { queries: { retry: retryApiQuery } },
  });
}
