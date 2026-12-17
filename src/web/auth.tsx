import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Me } from "@shared/types";
import { toast } from "sonner";
import { api, ApiError, setCsrfToken, UNAUTHENTICATED_EVENT } from "@/lib/api";
import { t } from "@/i18n";

type AuthState = { status: "loading" } | { status: "anon"; expired?: boolean; signedOut?: boolean } | { status: "error"; message: string } | { status: "ready"; me: Me };

interface AuthCtx {
  state: AuthState;
  /** Full (re)load: may move to anon/error. Use on startup and explicit retry. */
  refresh: () => void;
  /** Background refresh of /api/me (e.g. quota after uploads): only applies success, never unmounts the app. */
  refreshSilently: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx | null>(null);

/** Fired when storage usage may have changed (uploads finished, items purged). */
export const USAGE_CHANGED_EVENT = "filenest:usage-changed";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const userId = useRef<string | null>(null);
  /** Someone else signed in from another tab: start over, so nothing of the previous account stays on screen. */
  const switched = useCallback((me: Me) => {
    const other = userId.current !== null && userId.current !== me.user.id;
    userId.current = me.user.id;
    if (other) location.reload();
    return other;
  }, []);

  const refresh = useCallback(() => {
    api<Me>("/api/me")
      .then((me) => {
        if (switched(me)) return;
        setCsrfToken(me.csrfToken ?? "");
        setState({ status: "ready", me });
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) setState({ status: "anon" });
        else setState({ status: "error", message: e instanceof Error ? e.message : t("Failed to load") });
      });
  }, [switched]);

  const refreshSilently = useCallback(() => {
    api<Me>("/api/me")
      .then((me) => {
        if (switched(me)) return;
        setCsrfToken(me.csrfToken ?? "");
        setState((cur) => (cur.status === "ready" ? { status: "ready", me } : cur));
      })
      .catch(() => {
        /* keep the current state; a real 401 is handled by UNAUTHENTICATED_EVENT */
      });
  }, [switched]);

  useEffect(() => {
    refresh();
    // A 401 while signed in means the session ended on the server: the sign-in page says so.
    const onUnauth = () => setState((cur) => (cur.status === "ready" ? { status: "anon", expired: true } : cur.status === "anon" ? cur : { status: "anon" }));
    // Back to this tab: the session may have changed in another one.
    const onVisible = () => {
      if (document.visibilityState === "visible" && userId.current !== null) refreshSilently();
    };
    window.addEventListener(UNAUTHENTICATED_EVENT, onUnauth);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(UNAUTHENTICATED_EVENT, onUnauth);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, refreshSilently]);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (e) {
      // The session cookie is HttpOnly: if the server was not reached, the session is still open. Say so.
      if (!(e instanceof ApiError && e.status === 401)) return void toast.error(t("Couldn’t sign out. You are still signed in."));
    }
    setCsrfToken("");
    userId.current = null;
    setState({ status: "anon", signedOut: true });
  }, []);

  const value = useMemo(() => ({ state, refresh, refreshSilently, logout }), [state, refresh, refreshSilently, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

export function useMe(): Me {
  const { state } = useAuth();
  if (state.status !== "ready") throw new Error("not signed in");
  return state.me;
}
