import { useCallback, useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mediaQuery = window.matchMedia(query);
      // Safari 13 and older have only the old listener methods.
      if (!mediaQuery.addEventListener) {
        mediaQuery.addListener(onChange);
        return () => mediaQuery.removeListener(onChange);
      }
      mediaQuery.addEventListener("change", onChange);
      return () => mediaQuery.removeEventListener("change", onChange);
    },
    [query],
  );

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    // The server has no screen: render as not matching, as before.
    () => false,
  );
}
