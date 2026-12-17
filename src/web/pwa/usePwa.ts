import { useEffect, useRef, useState } from "react";

const UPDATE_CHECK_MS = 60 * 60_000;

/**
 * Service worker updates. A new SW waits (registerType: "prompt"); we only
 * activate + reload when the user agrees AND no upload is running.
 * An installed app can stay open for days, so it also looks for updates hourly
 * and when it comes back to the foreground.
 */
export function useSwUpdate(activeUploads: number) {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [pending, setPending] = useState(false);
  const updateRef = useRef<((reload?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let cancelled = false;
    let registration: ServiceWorkerRegistration | undefined;
    let last = Date.now();
    const check = () => {
      if (!registration || document.hidden || !navigator.onLine || Date.now() - last < UPDATE_CHECK_MS) return;
      last = Date.now();
      void registration.update().catch(() => {});
    };
    const timer = setInterval(check, UPDATE_CHECK_MS / 4);
    document.addEventListener("visibilitychange", check);
    void import("virtual:pwa-register").then(({ registerSW }) => {
      if (cancelled) return;
      updateRef.current = registerSW({
        immediate: true,
        onNeedRefresh: () => setNeedRefresh(true),
        onRegisteredSW: (_url, r) => {
          registration = r;
        },
      });
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (pending && activeUploads === 0) void updateRef.current?.(true);
  }, [pending, activeUploads]);

  return {
    needRefresh,
    waitingForUploads: pending && activeUploads > 0,
    applyUpdate: () => setPending(true),
  };
}
