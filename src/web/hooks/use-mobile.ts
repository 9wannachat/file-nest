import { useCallback, useSyncExternalStore } from "react";

/** Follows a media query; correct on the first render, so layouts do not flash. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (on: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", on);
      return () => mq.removeEventListener("change", on);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

export const useIsMobile = () => useMediaQuery("(max-width: 767px)");
